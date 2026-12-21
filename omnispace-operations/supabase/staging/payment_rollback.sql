-- Staging only. No committed transactions. Sequence numbers may advance.
begin;
set local lock_timeout='3s';
do $test$
declare
 c bigint; actor bigint; v bigint; m text; shipping text; address text; code text;
 a uuid; cart jsonb; q jsonb; r jsonb; sale bigint; pay bigint; f bigint; act text;
 before_qty bigint; before_stock bigint; uid uuid; offers jsonb; expected numeric;
begin
 select id,auth_user_id into strict c,uid from public.customers where auth_user_id is not null order by id desc limit 1;
 select id into strict actor from public.staff where is_active limit 1;
 select pv.id into strict v from public.product_variants pv join public.inventory_stock i on i.variant_id=pv.id
 join public.inventory_locations loc on loc.id=i.location_id join public.products prod on prod.id=pv.product_id
 where pv.is_active and prod.is_active and loc.is_active and loc.code='CENTRAL-WH' and pv.price=2800 and i.quantity_on_hand-i.quantity_reserved>=4 limit 1;
 perform set_config('request.jwt.claim.sub',uid::text,true);
 cart:=jsonb_build_array(jsonb_build_object('variant_id',v,'quantity',1));
 offers:=public.pg_store_vouchers_v1(cart,'Click & Collect','Cash',null);
 if jsonb_array_length(offers)<>3 or (offers->0->>'saving')::numeric is distinct from 280 or
 (offers->1->>'saving')::numeric is distinct from 150 or (offers->2->>'reason') is null then raise exception 'Voucher list %',offers; end if;
 foreach m in array array['E-wallet','Card','QR Payment','COD','Cash'] loop
  a:=gen_random_uuid();
  shipping:=case when m='Cash' then 'Click & Collect' else 'Delivery' end;
  address:=case when m<>'Cash' then 'Synthetic QA Manila - rollback only' end;
  cart:=jsonb_build_array(jsonb_build_object('variant_id',v,'quantity',case when m in ('E-wallet','QR Payment') then 2 else 1 end));
  code:=case m when 'E-wallet' then 'CHRISTMAS10' when 'Card' then 'HOLIDAY150' when 'QR Payment' then 'SPORTS500' end;
  expected:=case m when 'E-wallet' then 300 when 'Card' then 150 when 'QR Payment' then 500 else 0 end;
  select sum(quantity_reserved),sum(quantity_on_hand) into before_qty,before_stock from public.inventory_stock where variant_id=v;
  q:=public.customer_checkout_quote(c,cart,shipping,m,address,code);
  if (q->>'discount')::numeric is distinct from expected or (q->>'total_amount')::numeric is distinct from
    round(((q->>'subtotal')::numeric-expected+(q->>'delivery_fee')::numeric)*(1+(q->>'tax_rate')::numeric),2) then raise exception 'quote mismatch %',m; end if;
  r:=public.confirm_customer_checkout(c,a,cart,shipping,m,address,code,q);
  sale:=(r->>'sale_id')::bigint;
  if public.confirm_customer_checkout(c,a,cart,shipping,m,address,code,q) is distinct from r then raise exception 'attempt replay'; end if;
  select id into strict pay from public.payment_transactions where sale_id=sale;
  select id,case when status='Pending Store Acceptance' then 'accept' else 'prepare' end into strict f,act from public.order_fulfillments where sale_id=sale;
  if code is not null then
   if (select count(*) from public.discount_redemptions where sale_id=sale and status='Reserved')<>1 then raise exception 'reservation'; end if;
   begin
    perform public.update_order_fulfillment(f,act,actor);
    raise exception 'unpaid progression';
   exception when raise_exception then
    if sqlerrm not like 'Prepaid orders require%' then raise; end if;
   end;
   if m='E-wallet' then
    perform public.confirm_online_payment(pay);
    perform public.confirm_online_payment(pay);
    if not exists(select 1 from public.sales where id=sale and payment_status='Paid' and status='Confirmed')
      or (select count(*) from public.payment_transactions where sale_id=sale and status='Successful')<>1
      or (select count(*) from public.discount_redemptions where sale_id=sale and status='Redeemed')<>1
      or (select sum(discount_amount) from public.sale_items where sale_id=sale) is distinct from expected then raise exception 'settlement or allocation'; end if;
   else
    if m='Card' then perform public.fail_online_payment(pay);
    else
     update public.payment_transactions set expires_at=now()-interval '1 second',created_at=now()-interval '2 minutes' where id=pay;
     perform public.expire_online_payment(pay);
    end if;
    if not exists(select 1 from public.payment_transactions where id=pay and status=case when m='Card' then 'Failed' else 'Expired' end)
      or not exists(select 1 from public.sales where id=sale and status='Cancelled' and payment_status='Unpaid')
      or exists(select 1 from public.inventory_reservations where sale_id=sale and status='Active')
      or not exists(select 1 from public.discount_redemptions where sale_id=sale and status='Released')
      or (select sum(quantity_reserved) from public.inventory_stock where variant_id=v)<>before_qty then raise exception 'release %',m; end if;
    continue;
   end if;
  end if;
  perform public.update_order_fulfillment(f,act,actor);
  if (select sum(quantity_on_hand) from public.inventory_stock where variant_id=v)<>before_stock then raise exception 'unexpected inventory posting'; end if;
 end loop;
end $test$;
select 'PASS: quotes, vouchers, replay, pending gate, paid, failed, expired, COD and Cash' as rollback_checks;
rollback;
