-- Staging release: additive service-role-only quote and atomic idempotent checkout.
-- Existing create_online_order, reservations, settlement, FIFO and permissions remain untouched.
BEGIN;
CREATE TABLE public.customer_checkout_attempts (
 customer_id bigint NOT NULL REFERENCES public.customers(id),
 attempt_id uuid NOT NULL,
 request_hash text NOT NULL,
 sale_id bigint NOT NULL UNIQUE REFERENCES public.sales(id),
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(customer_id,attempt_id)
);
ALTER TABLE public.customer_checkout_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_checkout_attempts FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.customer_checkout_attempts TO service_role;

CREATE FUNCTION public.customer_checkout_quote(p_customer_id bigint,p_items jsonb,p_fulfillment text,p_payment text,p_address text,p_code text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE
 s public.business_settings%ROWTYPE; d public.discount_codes%ROWTYPE;
 subtotal numeric(12,2); eligible numeric(12,2); discount numeric(12,2):=0;
 fee numeric(12,2); tax numeric(12,2); payable numeric(12,2);
 lines jsonb; n integer; valid_n integer; code_id bigint; code_text text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.customers WHERE id=p_customer_id) THEN RAISE EXCEPTION 'Customer not found'; END IF;
 IF p_fulfillment IS NULL OR p_fulfillment NOT IN ('Delivery','Click & Collect') OR p_payment IS NULL OR p_payment NOT IN ('E-wallet','Card','Bank Transfer','QR Payment','Over-the-Counter','COD','Cash') OR (p_payment='COD' AND p_fulfillment<>'Delivery') OR (p_payment='Cash' AND p_fulfillment<>'Click & Collect') THEN RAISE EXCEPTION 'Choose a compatible fulfillment and payment method'; END IF;
 IF p_fulfillment='Delivery' AND (length(btrim(coalesce(p_address,'')))<10 OR length(p_address)>1000) THEN RAISE EXCEPTION 'Enter a complete delivery address'; END IF;
 IF p_fulfillment='Click & Collect' AND coalesce(btrim(p_address),'')<>'' THEN RAISE EXCEPTION 'Collection does not require a delivery address'; END IF;
 IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN RAISE EXCEPTION 'Invalid cart'; END IF;
 n:=jsonb_array_length(p_items);
 IF n<1 OR n>100 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_items) r(variant_id bigint,quantity integer) WHERE coalesce(r.variant_id,0)<=0 OR coalesce(r.quantity,0)<=0) OR n<>(SELECT count(DISTINCT r.variant_id) FROM jsonb_to_recordset(p_items) r(variant_id bigint,quantity integer)) THEN RAISE EXCEPTION 'Invalid or duplicate cart line'; END IF;
 SELECT count(*),sum(round(v.price*r.quantity,2)),jsonb_agg(jsonb_build_object('variant_id',v.id,'quantity',r.quantity,'unit_price',v.price,'subtotal',round(v.price*r.quantity,2)) ORDER BY v.id)
 INTO valid_n,subtotal,lines
 FROM jsonb_to_recordset(p_items) r(variant_id bigint,quantity integer)
 JOIN public.product_variants v ON v.id=r.variant_id AND v.is_active AND v.price>=0
 JOIN public.products p ON p.id=v.product_id AND p.is_active;
 IF valid_n<>n OR subtotal IS NULL THEN RAISE EXCEPTION 'One or more items are unavailable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.inventory_locations l WHERE l.is_active AND l.code IN ('CENTRAL-WH','MAIN-STORE') AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(p_items) r(variant_id bigint,quantity integer) LEFT JOIN public.inventory_stock st ON st.variant_id=r.variant_id AND st.location_id=l.id WHERE st.variant_id IS NULL OR st.quantity_on_hand-st.quantity_reserved<r.quantity)) THEN RAISE EXCEPTION 'The complete order is not available from one location'; END IF;
 SELECT * INTO s FROM public.business_settings WHERE is_active;
 IF NOT FOUND OR s.delivery_fee IS NULL OR s.tax_rate IS NULL THEN RAISE EXCEPTION 'Checkout totals unavailable'; END IF;
 fee:=CASE WHEN p_fulfillment='Delivery' THEN s.delivery_fee ELSE 0 END;
 IF nullif(btrim(p_code),'') IS NOT NULL THEN
  SELECT * INTO d FROM public.discount_codes WHERE upper(code)=upper(btrim(p_code)) ORDER BY id LIMIT 1;
  IF NOT FOUND OR NOT d.is_active OR d.starts_at>now() OR (d.expires_at IS NOT NULL AND d.expires_at<=now()) THEN RAISE EXCEPTION 'Discount code is unavailable or expired'; END IF;
  IF d.total_usage_limit IS NOT NULL AND (SELECT count(*) FROM public.discount_redemptions r WHERE r.discount_code_id=d.id AND (r.status='Redeemed' OR (r.status='Reserved' AND (r.expires_at IS NULL OR r.expires_at>now()))))>=d.total_usage_limit THEN RAISE EXCEPTION 'Discount code usage limit reached'; END IF;
  IF d.per_customer_usage_limit IS NOT NULL AND (SELECT count(*) FROM public.discount_redemptions r WHERE r.discount_code_id=d.id AND r.customer_id=p_customer_id AND (r.status='Redeemed' OR (r.status='Reserved' AND (r.expires_at IS NULL OR r.expires_at>now()))))>=d.per_customer_usage_limit THEN RAISE EXCEPTION 'Your discount usage limit has been reached'; END IF;
  IF d.scope='Order-wide' THEN eligible:=subtotal; ELSE
   SELECT coalesce(sum(round(v.price*r.quantity,2)),0) INTO eligible FROM jsonb_to_recordset(p_items) r(variant_id bigint,quantity integer)
   JOIN public.product_variants v ON v.id=r.variant_id JOIN public.products p ON p.id=v.product_id
   WHERE EXISTS(SELECT 1 FROM public.discount_code_products x WHERE x.discount_code_id=d.id AND x.product_id=p.id)
    OR EXISTS(SELECT 1 FROM public.discount_code_brands x WHERE x.discount_code_id=d.id AND x.brand_id=p.brand_id)
    OR EXISTS(SELECT 1 FROM public.discount_code_departments x WHERE x.discount_code_id=d.id AND x.department_id=p.department_id);
  END IF;
  IF eligible<=0 OR eligible<d.min_purchase_amount THEN RAISE EXCEPTION 'The selected items do not meet the discount requirements'; END IF;
  IF d.discount_type='Percentage' THEN discount:=round(eligible*d.discount_value/100,2); IF d.max_discount_amount IS NOT NULL THEN discount:=least(discount,d.max_discount_amount); END IF;
  ELSIF d.discount_type='Fixed Amount' THEN discount:=d.discount_value;
  ELSE RAISE EXCEPTION 'Discount code is unsupported'; END IF;
  discount:=least(discount,eligible); IF discount<=0 THEN RAISE EXCEPTION 'No discount applies to this order'; END IF;
  code_id:=d.id;code_text:=d.code;
 END IF;
 payable:=round(subtotal-discount+fee,2);
 IF payable<0 OR (payable=0 AND discount=0) THEN RAISE EXCEPTION 'Invalid checkout total'; END IF;
 tax:=round(payable*s.tax_rate,2);
 RETURN jsonb_build_object('lines',lines,'subtotal',subtotal,'discount',discount,'delivery_fee',fee,'tax_rate',s.tax_rate,'tax_amount',tax,'total_amount',payable+tax,'discount_code_id',code_id,'discount_code',code_text,'fulfillment_method',p_fulfillment,'payment_method',p_payment);
END $$;

CREATE FUNCTION public.confirm_customer_checkout(p_customer_id bigint,p_attempt uuid,p_items jsonb,p_fulfillment text,p_payment text,p_address text,p_code text,p_expected jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE h text; prior public.customer_checkout_attempts%ROWTYPE; q jsonb; result jsonb; actual_lines jsonb; k text; sale bigint;
BEGIN
 IF p_attempt IS NULL OR p_expected IS NULL THEN RAISE EXCEPTION 'Checkout review is required'; END IF;
 h:=encode(sha256(convert_to(jsonb_build_object('items',p_items,'fulfillment',p_fulfillment,'payment',p_payment,'address',p_address,'discount',p_code,'expected',p_expected)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(p_customer_id::text||':'||p_attempt::text,0));
 SELECT * INTO prior FROM public.customer_checkout_attempts WHERE customer_id=p_customer_id AND attempt_id=p_attempt;
 IF FOUND THEN
  IF prior.request_hash<>h THEN RAISE EXCEPTION 'Checkout attempt does not match the original request'; END IF;
  RETURN prior.result;
 END IF;
 q:=public.customer_checkout_quote(p_customer_id,p_items,p_fulfillment,p_payment,p_address,p_code);
 IF q IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'Prices, stock or discount changed. Review checkout again'; END IF;
 result:=public.create_online_order(p_customer_id,p_items,p_fulfillment,p_payment,p_address,(q->>'discount_code_id')::bigint);
 sale:=(result->>'sale_id')::bigint;
 FOREACH k IN ARRAY ARRAY['subtotal','discount','delivery_fee','tax_rate','tax_amount','total_amount'] LOOP
  IF (result->k) IS DISTINCT FROM (q->k) THEN RAISE EXCEPTION 'Checkout amounts changed. Review checkout again'; END IF;
 END LOOP;
 SELECT jsonb_agg(jsonb_build_object('variant_id',variant_id,'quantity',quantity,'unit_price',unit_price,'subtotal',subtotal) ORDER BY variant_id) INTO actual_lines FROM public.sale_items WHERE sale_id=sale;
 IF actual_lines IS DISTINCT FROM q->'lines' THEN RAISE EXCEPTION 'Checkout item prices changed. Review checkout again'; END IF;
 INSERT INTO public.customer_checkout_attempts(customer_id,attempt_id,request_hash,sale_id,result) VALUES(p_customer_id,p_attempt,h,sale,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.customer_checkout_quote(bigint,jsonb,text,text,text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.confirm_customer_checkout(bigint,uuid,jsonb,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.customer_checkout_quote(bigint,jsonb,text,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.confirm_customer_checkout(bigint,uuid,jsonb,text,text,text,text,jsonb) TO service_role;
CREATE FUNCTION public.customer_order_index(p_customer_id bigint,p_search text,p_status text,p_sort text,p_offset integer,p_limit integer)
RETURNS SETOF bigint LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT s.id FROM public.sales s
 LEFT JOIN public.order_fulfillments f ON f.sale_id=s.id
 WHERE s.customer_id=p_customer_id AND s.sales_channel='Online'
 AND (coalesce(p_search,'')='' OR strpos(lower(s.order_number),lower(p_search))>0 OR EXISTS(
 SELECT 1 FROM public.sale_items i JOIN public.product_variants v ON v.id=i.variant_id JOIN public.products p ON p.id=v.product_id WHERE i.sale_id=s.id AND strpos(lower(p.name),lower(p_search))>0))
 AND (coalesce(p_status,'')='' OR s.status=p_status OR s.payment_status=p_status OR f.status=p_status)
 ORDER BY CASE WHEN p_sort='oldest' THEN s.created_at END ASC, CASE WHEN p_sort<>'oldest' THEN s.created_at END DESC,
 CASE WHEN p_sort='oldest' THEN s.id END ASC, s.id DESC
 OFFSET greatest(p_offset,0) LIMIT least(greatest(p_limit,1),101)
$$;
REVOKE ALL ON FUNCTION public.customer_order_index(bigint,text,text,text,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.customer_order_index(bigint,text,text,text,integer,integer) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
