--
-- PostgreSQL database dump
--

\restrict QqkSqRC6v7vaJeUTOCfMveP4OsSjlg5pAWpskzVDcKeudbAkQwA5IazQAErBUIz

-- Dumped from database version 17.12
-- Dumped by pg_dump version 17.12

-- Started on 2026-12-13 18:07:45

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- TOC entry 38 (class 2615 OID 2200)
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- TOC entry 4672 (class 0 OID 0)
-- Dependencies: 38
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- TOC entry 633 (class 1255 OID 19255)
-- Name: adjust_inventory_stock(bigint, bigint, integer, bigint, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.adjust_inventory_stock(p_variant_id bigint, p_location_id bigint, p_quantity_change integer, p_staff_id bigint, p_movement_type text DEFAULT 'Adjustment'::text, p_notes text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_stock public.inventory_stock%ROWTYPE;
BEGIN
    IF p_staff_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.staff
        WHERE id = p_staff_id
          AND is_active IS TRUE
          AND role IN ('Admin', 'Manager', 'Inventory Staff')
    ) THEN
        RAISE EXCEPTION 'An active authorized staff member is required.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_locations
        WHERE id = p_location_id
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Inventory location is inactive or does not exist.';
    END IF;
    IF p_quantity_change IS NULL OR p_quantity_change = 0 THEN
        RAISE EXCEPTION 'Quantity change must not be zero.';
    END IF;

    IF p_movement_type NOT IN ('Adjustment', 'Damage') THEN
        RAISE EXCEPTION 'Invalid adjustment movement type.';
    END IF;

    SELECT *
    INTO v_stock
    FROM public.inventory_stock
    WHERE variant_id = p_variant_id
      AND location_id = p_location_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Inventory record not found.';
    END IF;

    IF v_stock.quantity_on_hand + p_quantity_change
       < v_stock.quantity_reserved THEN
        RAISE EXCEPTION 'Adjustment would reduce stock below reserved quantity.';
    END IF;

    UPDATE public.inventory_stock
    SET
        quantity_on_hand = quantity_on_hand + p_quantity_change,
        updated_at = now()
    WHERE variant_id = p_variant_id
      AND location_id = p_location_id;

    INSERT INTO public.inventory_movements (
        variant_id,
        location_id,
        movement_type,
        quantity_change,
        reference_type,
        notes,
        performed_by
    )
    VALUES (
        p_variant_id,
        p_location_id,
        p_movement_type,
        p_quantity_change,
        'Adjustment',
        p_notes,
        p_staff_id
    );

    RETURN jsonb_build_object(
        'message', 'Inventory adjusted successfully.',
        'variant_id', p_variant_id,
        'location_id', p_location_id,
        'quantity_change', p_quantity_change,
        'quantity_on_hand', v_stock.quantity_on_hand + p_quantity_change,
        'quantity_reserved', v_stock.quantity_reserved
    );
END;
$$;


--
-- TOC entry 612 (class 1255 OID 18885)
-- Name: approve_return(bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approve_return(p_return_id bigint) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_sale_id bigint;
    v_sale_status text;
    v_payment_status text;
    v_return_status text;
    v_item record;
    v_returned integer;
    v_sold integer;
BEGIN
    SELECT sale_id, status
    INTO v_sale_id, v_return_status
    FROM public.returns
    WHERE id = p_return_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Return request not found.';
    END IF;

    IF v_return_status <> 'Pending' THEN
        RAISE EXCEPTION 'Only pending returns can be approved.';
    END IF;

    SELECT status, payment_status
    INTO v_sale_status, v_payment_status
    FROM public.sales
    WHERE id = v_sale_id
    FOR UPDATE;

    IF v_sale_status <> 'Completed'
       OR v_payment_status <> 'Paid' THEN
        RAISE EXCEPTION 'Sale is not eligible for return approval.';
    END IF;

    -- Revalidate every requested item
    FOR v_item IN
        SELECT sale_item_id, quantity
        FROM public.return_items
        WHERE return_id = p_return_id
        FOR UPDATE
    LOOP
        SELECT quantity
        INTO v_sold
        FROM public.sale_items
        WHERE id = v_item.sale_item_id
        FOR UPDATE;

        SELECT COALESCE(SUM(ri.quantity), 0)
        INTO v_returned
        FROM public.return_items ri
        JOIN public.returns r
            ON r.id = ri.return_id
        WHERE ri.sale_item_id = v_item.sale_item_id
          AND r.status <> 'Rejected';

        IF v_returned > v_sold THEN
            RAISE EXCEPTION
                'Return quantity exceeds the purchased quantity.';
        END IF;
    END LOOP;

    UPDATE public.returns
    SET status = 'Approved'
    WHERE id = p_return_id;

    RETURN p_return_id;
END;
$$;


--
-- TOC entry 640 (class 1255 OID 19280)
-- Name: bulk_create_products(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.bulk_create_products(p_products jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $_$
DECLARE
    v_product jsonb;
    v_product_id bigint;
    v_created_ids jsonb := '[]'::jsonb;
BEGIN
    -- Validate batch.
    IF p_products IS NULL
       OR pg_catalog.jsonb_typeof(p_products) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Products must be a JSON array.';
    END IF;

    IF pg_catalog.jsonb_array_length(p_products) < 1
       OR pg_catalog.jsonb_array_length(p_products) > 100 THEN
        RAISE EXCEPTION 'Product batch must contain between 1 and 100 products.';
    END IF;

    -- Validate product-level structure before extracting typed values.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        WHERE pg_catalog.jsonb_typeof(p.value) IS DISTINCT FROM 'object'
           OR pg_catalog.jsonb_typeof(p.value->'department_id') IS DISTINCT FROM 'number'
           OR (p.value->>'department_id') !~ '^[1-9][0-9]*$'
           OR (
                p.value ? 'brand_id'
                AND pg_catalog.jsonb_typeof(p.value->'brand_id') NOT IN ('number', 'null')
           )
           OR (
                pg_catalog.jsonb_typeof(p.value->'brand_id') = 'number'
                AND (p.value->>'brand_id') !~ '^[1-9][0-9]*$'
           )
           OR pg_catalog.jsonb_typeof(p.value->'name') IS DISTINCT FROM 'string'
           OR pg_catalog.jsonb_typeof(p.value->'slug') IS DISTINCT FROM 'string'
           OR (
                p.value ? 'description'
                AND pg_catalog.jsonb_typeof(p.value->'description') NOT IN ('string', 'null')
           )
           OR (
                p.value ? 'image_url'
                AND pg_catalog.jsonb_typeof(p.value->'image_url') NOT IN ('string', 'null')
           )
           OR pg_catalog.jsonb_typeof(p.value->'audiences') IS DISTINCT FROM 'array'
           OR pg_catalog.jsonb_typeof(p.value->'activity_ids') IS DISTINCT FROM 'array'
           OR pg_catalog.jsonb_typeof(p.value->'variants') IS DISTINCT FROM 'array'
           OR pg_catalog.jsonb_array_length(p.value->'audiences') = 0
           OR pg_catalog.jsonb_array_length(p.value->'activity_ids') = 0
           OR pg_catalog.jsonb_array_length(p.value->'variants') = 0
    ) THEN
        RAISE EXCEPTION 'One or more products have invalid or missing fields.';
    END IF;

    -- Validate audience and activity ID elements.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.value->'audiences') AS a(value)
        WHERE pg_catalog.jsonb_typeof(a.value) IS DISTINCT FROM 'string'
           OR a.value #>> '{}' NOT IN ('Men', 'Women', 'Kids', 'Unisex')
    ) THEN
        RAISE EXCEPTION 'One or more products contain invalid audiences.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.value->'activity_ids') AS a(value)
        WHERE pg_catalog.jsonb_typeof(a.value) IS DISTINCT FROM 'number'
           OR (a.value #>> '{}') !~ '^[1-9][0-9]*$'
    ) THEN
        RAISE EXCEPTION 'Activity IDs must be positive integers.';
    END IF;

    -- Validate variant structures and values.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.value->'variants') AS v(value)
        WHERE pg_catalog.jsonb_typeof(v.value) IS DISTINCT FROM 'object'
           OR pg_catalog.jsonb_typeof(v.value->'sku') IS DISTINCT FROM 'string'
           OR pg_catalog.btrim(v.value->>'sku') = ''
           OR pg_catalog.length(v.value->>'sku') > 100
           OR pg_catalog.jsonb_typeof(v.value->'price') IS DISTINCT FROM 'number'
           OR (v.value->>'price')::numeric < 0
           OR (v.value->>'price')::numeric > 9999999999.99
           OR pg_catalog.jsonb_typeof(v.value->'stock_quantity') IS DISTINCT FROM 'number'
           OR (v.value->>'stock_quantity') !~ '^(0|[1-9][0-9]*)$'
           OR (v.value->>'stock_quantity')::numeric > 2147483647
           OR (
                v.value ? 'size'
                AND pg_catalog.jsonb_typeof(v.value->'size') NOT IN ('string', 'null')
           )
           OR (
                v.value ? 'color'
                AND pg_catalog.jsonb_typeof(v.value->'color') NOT IN ('string', 'null')
           )
           OR (
                v.value ? 'material'
                AND pg_catalog.jsonb_typeof(v.value->'material') NOT IN ('string', 'null')
           )
           OR (
                v.value ? 'attributes'
                AND pg_catalog.jsonb_typeof(v.value->'attributes') NOT IN ('object', 'null')
           )
    ) THEN
        RAISE EXCEPTION 'One or more product variants contain invalid fields.';
    END IF;

    -- Reject duplicate SKUs anywhere in the submitted batch.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.value->'variants') AS v(value)
        GROUP BY pg_catalog.lower(pg_catalog.btrim(v.value->>'sku'))
        HAVING pg_catalog.count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate SKU found across the product batch.';
    END IF;

    -- Reject SKUs already used by existing variants, ignoring case.
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(p_products) AS p(value)
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(p.value->'variants') AS v(value)
        JOIN public.product_variants AS existing
          ON pg_catalog.lower(existing.sku) =
             pg_catalog.lower(pg_catalog.btrim(v.value->>'sku'))
    ) THEN
        RAISE EXCEPTION 'One or more SKUs already exist.';
    END IF;

    -- Create each product using the existing validated RPC.
    -- Any failure rolls back the entire batch.
    FOR v_product IN
        SELECT p.value
        FROM pg_catalog.jsonb_array_elements(p_products)
             WITH ORDINALITY AS p(value, position)
        ORDER BY p.position
    LOOP
        v_product_id := public.create_product(
            (v_product->>'department_id')::bigint,
            CASE
                WHEN pg_catalog.jsonb_typeof(v_product->'brand_id') = 'null'
                     OR NOT (v_product ? 'brand_id')
                THEN NULL
                ELSE (v_product->>'brand_id')::bigint
            END,
            v_product->>'name',
            v_product->>'slug',
            v_product->>'description',
            v_product->>'image_url',
            ARRAY(
                SELECT a.value
                FROM pg_catalog.jsonb_array_elements_text(v_product->'audiences') AS a(value)
            ),
            ARRAY(
                SELECT a.value::bigint
                FROM pg_catalog.jsonb_array_elements_text(v_product->'activity_ids') AS a(value)
            ),
            v_product->'variants'
        );

        v_created_ids := v_created_ids || pg_catalog.jsonb_build_array(v_product_id);
    END LOOP;

    RETURN v_created_ids;
END;
$_$;


--
-- TOC entry 638 (class 1255 OID 19261)
-- Name: cancel_purchase(bigint, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_purchase(p_purchase_id bigint, p_staff_id bigint) RETURNS bigint
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_purchase public.purchases%ROWTYPE;
BEGIN
    IF p_staff_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.staff
        WHERE id = p_staff_id
          AND is_active IS TRUE
          AND role IN ('Admin', 'Manager', 'Inventory Staff')
    ) THEN
        RAISE EXCEPTION 'An active authorized staff member is required.';
    END IF;

    SELECT *
    INTO v_purchase
    FROM public.purchases
    WHERE id = p_purchase_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Purchase not found.';
    END IF;

    IF v_purchase.status NOT IN ('Draft', 'Ordered') THEN
        RAISE EXCEPTION 'This purchase cannot be cancelled.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.purchase_items
        WHERE purchase_id = p_purchase_id
          AND received_quantity > 0
    ) THEN
        RAISE EXCEPTION 'A purchase with received items cannot be cancelled.';
    END IF;

    UPDATE public.purchases
    SET status = 'Cancelled',
        cancelled_by = p_staff_id,
        updated_by = p_staff_id,
        updated_at = now()
    WHERE id = p_purchase_id;

    RETURN p_purchase_id;
END;
$$;


--
-- TOC entry 632 (class 1255 OID 19217)
-- Name: complete_order_cancellation_refund(bigint, bigint, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_order_cancellation_refund(p_refund_id bigint, p_processed_by bigint, p_reference_number text DEFAULT NULL::text, p_notes text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_refund public.refund_transactions%ROWTYPE;
    v_cancellation public.order_cancellations%ROWTYPE;
    v_total_paid numeric(12,2);
    v_total_refunded numeric(12,2);
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.staff
        WHERE id = p_processed_by
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Active staff account required.';
    END IF;

    SELECT *
    INTO v_refund
    FROM public.refund_transactions
    WHERE id = p_refund_id
      AND cancellation_id IS NOT NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cancellation refund not found.';
    END IF;

    IF v_refund.status <> 'Pending' THEN
        RAISE EXCEPTION 'Refund is not pending.';
    END IF;

    SELECT *
    INTO v_cancellation
    FROM public.order_cancellations
    WHERE id = v_refund.cancellation_id
    FOR UPDATE;

    IF NOT FOUND OR v_cancellation.status <> 'Approved' THEN
        RAISE EXCEPTION 'Cancellation is not approved.';
    END IF;

    -- This function must only be called after the actual
    -- refund has been issued.
    UPDATE public.refund_transactions
    SET status = 'Successful',
        processed_by = p_processed_by,
        processed_at = now(),
        reference_number = p_reference_number,
        notes = p_notes
    WHERE id = p_refund_id;

    SELECT COALESCE(SUM(pt.amount), 0)
    INTO v_total_paid
    FROM public.payment_transactions pt
    JOIN public.sales s ON s.id = pt.sale_id
    WHERE s.id = v_cancellation.sale_id
      AND pt.status = 'Successful';

    SELECT COALESCE(SUM(rt.amount), 0)
    INTO v_total_refunded
    FROM public.refund_transactions rt
    JOIN public.payment_transactions pt
      ON pt.id = rt.payment_transaction_id
    WHERE pt.sale_id = v_cancellation.sale_id
      AND rt.status = 'Successful';

    IF v_total_paid > 0
       AND v_total_refunded >= v_total_paid THEN

        UPDATE public.sales
        SET payment_status = 'Refunded'
        WHERE id = v_cancellation.sale_id;

    END IF;

    -- Complete the cancellation only after every associated
    -- cancellation refund is successful.
    IF NOT EXISTS (
        SELECT 1
        FROM public.refund_transactions
        WHERE cancellation_id = v_cancellation.id
          AND status <> 'Successful'
    ) THEN
        UPDATE public.order_cancellations
        SET status = 'Completed'
        WHERE id = v_cancellation.id;
    END IF;

    RETURN true;
END;
$$;


--
-- TOC entry 623 (class 1255 OID 19170)
-- Name: confirm_online_payment(bigint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.confirm_online_payment(p_payment_transaction_id bigint, p_reference_number text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_payment public.payment_transactions%ROWTYPE;
    v_sale public.sales%ROWTYPE;
BEGIN
    SELECT *
    INTO v_payment
    FROM public.payment_transactions
    WHERE id = p_payment_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment transaction not found.';
    END IF;

    IF v_payment.status = 'Successful' THEN
        RETURN true;
    END IF;

    IF v_payment.status <> 'Pending' THEN
        RAISE EXCEPTION 'Payment is no longer pending.';
    END IF;

    IF v_payment.expires_at IS NOT NULL
       AND v_payment.expires_at <= now() THEN
        RAISE EXCEPTION 'Payment has expired.';
    END IF;

    SELECT *
    INTO v_sale
    FROM public.sales
    WHERE id = v_payment.sale_id
    FOR UPDATE;

    IF NOT FOUND OR v_sale.sales_channel <> 'Online' THEN
        RAISE EXCEPTION 'Online order not found.';
    END IF;

    IF v_sale.status = 'Cancelled'
       OR v_sale.payment_status <> 'Unpaid' THEN
        RAISE EXCEPTION 'Order cannot accept this payment.';
    END IF;

    UPDATE public.payment_transactions
    SET status = 'Successful',
        paid_at = now(),
        reference_number = COALESCE(
            NULLIF(btrim(p_reference_number), ''),
            reference_number
        ),
        expires_at = NULL
    WHERE id = p_payment_transaction_id;

    UPDATE public.sales
    SET payment_status = 'Paid',
        status = CASE
            WHEN status = 'Pending' THEN 'Confirmed'
            ELSE status
        END
    WHERE id = v_sale.id;

    -- Successful payment keeps the stock reservation,
    -- but removes its payment-expiration deadline.
    UPDATE public.inventory_reservations
    SET expires_at = NULL
    WHERE sale_id = v_sale.id
      AND status = 'Active';

    PERFORM public.finalize_discount_redemption(
        v_sale.id,
        'Redeemed'
    );

    RETURN true;
END;
$$;


--
-- TOC entry 606 (class 1255 OID 18690)
-- Name: create_online_order(bigint, jsonb, text, text, text, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_online_order(p_customer_id bigint, p_items jsonb, p_fulfillment_method text, p_payment_method text, p_shipping_address text DEFAULT NULL::text, p_discount_code_id bigint DEFAULT NULL::bigint) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $_$
DECLARE
    v_settings public.business_settings%ROWTYPE;
    v_discount public.discount_codes%ROWTYPE;
    v_location_id bigint;
    v_location_code text;
    v_sale_id bigint;
    v_fulfillment_id bigint;
    v_redemption_id bigint;
    v_order_number text;
    v_subtotal numeric(12,2);
    v_discount_amount numeric(12,2) := 0;
    v_delivery_fee numeric(12,2) := 0;
    v_tax_rate numeric(5,4);
    v_tax_amount numeric(12,2);
    v_total_amount numeric(12,2);
    v_eligible_subtotal numeric(12,2);
    v_payment_expires_at timestamptz;
    v_fulfillment_status text;
    v_provider text;
    v_item_count integer;
    v_distinct_item_count integer;
    v_invalid_count integer;
    v_updated_count integer;
BEGIN
    -- Basic arguments and delivery/payment compatibility.
    IF p_customer_id IS NULL OR p_customer_id <= 0 THEN
        RAISE EXCEPTION 'Invalid customer.';
    END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Cart must be a JSON array.';
    END IF;

    -- Keep array_length out of the same boolean expression as the type check:
    -- SQL expression evaluation order is not guaranteed.
    IF jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Cart must contain at least one item.';
    END IF;

    IF p_fulfillment_method IS NULL
       OR p_fulfillment_method NOT IN ('Delivery', 'Click & Collect') THEN
        RAISE EXCEPTION 'Invalid fulfillment method.';
    END IF;

    IF p_payment_method IS NULL OR p_payment_method NOT IN (
        'E-wallet', 'Card', 'Bank Transfer', 'QR Payment',
        'Over-the-Counter', 'COD', 'Cash'
    ) THEN
        RAISE EXCEPTION 'Invalid online payment method.';
    END IF;

    IF p_fulfillment_method = 'Delivery'
       AND (p_shipping_address IS NULL OR btrim(p_shipping_address) = '') THEN
        RAISE EXCEPTION 'Delivery address is required.';
    END IF;

    IF p_fulfillment_method = 'Click & Collect'
       AND p_shipping_address IS NOT NULL
       AND btrim(p_shipping_address) <> '' THEN
        RAISE EXCEPTION 'Shipping address is not used for Click & Collect.';
    END IF;

    IF p_payment_method = 'COD' AND p_fulfillment_method <> 'Delivery' THEN
        RAISE EXCEPTION 'COD is available only for Delivery.';
    END IF;

    IF p_payment_method = 'Cash' AND p_fulfillment_method <> 'Click & Collect' THEN
        RAISE EXCEPTION 'Cash at Store is available only for Click & Collect.';
    END IF;

    -- Validate every JSON element before any typed recordset casts occur.
    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS e(value)
        WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'object'
           OR NOT (e.value ? 'variant_id')
           OR NOT (e.value ? 'quantity')
           OR jsonb_typeof(e.value->'variant_id') IS DISTINCT FROM 'number'
           OR jsonb_typeof(e.value->'quantity') IS DISTINCT FROM 'number'
           OR (e.value->>'variant_id') !~ '^[1-9][0-9]*$'
           OR (e.value->>'quantity') !~ '^[1-9][0-9]*$'
           OR length(e.value->>'variant_id') > 18
           OR length(e.value->>'quantity') > 9
    ) THEN
        RAISE EXCEPTION 'Each cart item must contain a positive integer variant_id and quantity.';
    END IF;

    SELECT COUNT(*)::integer, COUNT(DISTINCT (e.value->>'variant_id'))::integer
    INTO v_item_count, v_distinct_item_count
    FROM jsonb_array_elements(p_items) AS e(value);

    IF v_item_count > 100 THEN
        RAISE EXCEPTION 'Cart contains too many line items.';
    END IF;

    -- Aggregate repeated variants and prevent integer overflow.
    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
        HAVING SUM((e.value->>'quantity')::numeric) > 2147483647
    ) THEN
        RAISE EXCEPTION 'Requested quantity is too large.';
    END IF;

    -- Ensure customer exists. Ownership is established by FastAPI before
    -- this service-role-only function is called.
    PERFORM 1 FROM public.customers WHERE id = p_customer_id FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer record not found.';
    END IF;

    -- Lock the product and variant rows so price/active status cannot change
    -- between calculation and creation of the sale-item price snapshots.
    PERFORM pv.id
    FROM public.product_variants AS pv
    JOIN public.products AS p ON p.id = pv.product_id
    JOIN (
        SELECT (e.value->>'variant_id')::bigint AS variant_id
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
    ) AS requested ON requested.variant_id = pv.id
    WHERE pv.is_active = true AND p.is_active = true
    ORDER BY pv.id
    FOR SHARE OF pv, p;

    SELECT COUNT(*)::integer INTO v_invalid_count
    FROM (
        SELECT (e.value->>'variant_id')::bigint AS variant_id
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
    ) AS requested
    LEFT JOIN public.product_variants AS pv ON pv.id = requested.variant_id
    LEFT JOIN public.products AS p ON p.id = pv.product_id
    WHERE pv.id IS NULL OR pv.is_active IS DISTINCT FROM true
       OR p.id IS NULL OR p.is_active IS DISTINCT FROM true
       OR pv.price IS NULL OR pv.price < 0;

    IF v_invalid_count > 0 THEN
        RAISE EXCEPTION 'One or more products are unavailable or have an invalid price.';
    END IF;

    -- Lock settings to keep fee and tax configuration consistent throughout
    -- this checkout transaction.
    SELECT * INTO v_settings
    FROM public.business_settings
    WHERE is_active = true
    FOR SHARE;

    IF NOT FOUND OR v_settings.delivery_fee IS NULL OR v_settings.tax_rate IS NULL THEN
        RAISE EXCEPTION 'Business delivery fee and tax rate must be configured before checkout.';
    END IF;

    v_tax_rate := v_settings.tax_rate;
    IF p_fulfillment_method = 'Delivery' THEN
        v_delivery_fee := v_settings.delivery_fee;
    ELSE
        v_delivery_fee := 0;
    END IF;

    -- Calculate subtotal from authoritative database prices, rounded per line
    -- to match the sale_items snapshots exactly.
    SELECT ROUND(SUM(ROUND(pv.price * requested.quantity, 2)), 2)
    INTO v_subtotal
    FROM (
        SELECT (e.value->>'variant_id')::bigint AS variant_id,
               SUM((e.value->>'quantity')::bigint)::bigint AS quantity
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
    ) AS requested
    JOIN public.product_variants AS pv ON pv.id = requested.variant_id;

    IF v_subtotal IS NULL OR v_subtotal < 0 THEN
        RAISE EXCEPTION 'Invalid order subtotal.';
    END IF;

    -- Optional single discount code. The row lock serializes all reservations
    -- using this code so usage limits cannot be exceeded concurrently.
    IF p_discount_code_id IS NOT NULL THEN
        SELECT * INTO v_discount
        FROM public.discount_codes
        WHERE id = p_discount_code_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Discount code not found.';
        END IF;

        IF NOT v_discount.is_active
           OR v_discount.starts_at > now()
           OR (v_discount.expires_at IS NOT NULL AND v_discount.expires_at <= now()) THEN
            RAISE EXCEPTION 'Discount code is unavailable.';
        END IF;

        IF v_discount.scope = 'Order-wide' THEN
            v_eligible_subtotal := v_subtotal;
        ELSE
            SELECT ROUND(COALESCE(SUM(ROUND(pv.price * requested.quantity, 2)), 0), 2)
            INTO v_eligible_subtotal
            FROM (
                SELECT (e.value->>'variant_id')::bigint AS variant_id,
                       SUM((e.value->>'quantity')::bigint)::bigint AS quantity
                FROM jsonb_array_elements(p_items) AS e(value)
                GROUP BY (e.value->>'variant_id')::bigint
            ) AS requested
            JOIN public.product_variants AS pv ON pv.id = requested.variant_id
            JOIN public.products AS p ON p.id = pv.product_id
            WHERE EXISTS (
                SELECT 1 FROM public.discount_code_products AS dp
                WHERE dp.discount_code_id = p_discount_code_id AND dp.product_id = p.id
            ) OR EXISTS (
                SELECT 1 FROM public.discount_code_brands AS db
                WHERE db.discount_code_id = p_discount_code_id AND db.brand_id = p.brand_id
            ) OR EXISTS (
                SELECT 1 FROM public.discount_code_departments AS dd
                WHERE dd.discount_code_id = p_discount_code_id AND dd.department_id = p.department_id
            );

            IF v_eligible_subtotal <= 0 THEN
                RAISE EXCEPTION 'No eligible products for this discount.';
            END IF;
        END IF;

        IF v_eligible_subtotal < v_discount.min_purchase_amount THEN
            RAISE EXCEPTION 'Minimum purchase requirement not met.';
        END IF;

        IF v_discount.discount_type = 'Percentage' THEN
            v_discount_amount := ROUND(v_eligible_subtotal * v_discount.discount_value / 100, 2);
            IF v_discount.max_discount_amount IS NOT NULL THEN
                v_discount_amount := LEAST(v_discount_amount, v_discount.max_discount_amount);
            END IF;
        ELSIF v_discount.discount_type = 'Fixed Amount' THEN
            v_discount_amount := v_discount.discount_value;
        ELSE
            RAISE EXCEPTION 'Unsupported discount type.';
        END IF;

        v_discount_amount := LEAST(v_discount_amount, v_eligible_subtotal);
    END IF;

    -- Product prices and delivery fee are tax-exclusive. Apply discounts
    -- before tax, then add tax to the taxable amount to calculate the payable total.
    v_total_amount := ROUND(v_subtotal - v_discount_amount + v_delivery_fee, 2);
    IF v_total_amount < 0 THEN
        RAISE EXCEPTION 'Invalid order total.';
    END IF;

    IF v_total_amount = 0 AND v_discount_amount = 0 THEN
        RAISE EXCEPTION 'A zero-balance order must be fully covered by a discount.';
    END IF;

    v_tax_amount := ROUND(v_total_amount * v_tax_rate, 2);
    v_total_amount := v_total_amount + v_tax_amount;

    CASE p_payment_method
        WHEN 'E-wallet' THEN v_payment_expires_at := now() + interval '30 minutes';
        WHEN 'Card' THEN v_payment_expires_at := now() + interval '30 minutes';
        WHEN 'Bank Transfer' THEN v_payment_expires_at := now() + interval '24 hours';
        WHEN 'QR Payment' THEN v_payment_expires_at := now() + interval '24 hours';
        WHEN 'Over-the-Counter' THEN v_payment_expires_at := now() + interval '24 hours';
        ELSE v_payment_expires_at := NULL;
    END CASE;

    -- Lock candidate locations first, then all existing stock rows for the
    -- requested variants in a stable order. Missing stock rows mean unavailable.
    PERFORM loc.id
    FROM public.inventory_locations AS loc
    WHERE loc.is_active = true AND loc.code IN ('CENTRAL-WH', 'MAIN-STORE')
    ORDER BY loc.id
    FOR SHARE OF loc;

    PERFORM st.variant_id
    FROM public.inventory_stock AS st
    JOIN (
        SELECT (e.value->>'variant_id')::bigint AS variant_id
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
    ) AS requested ON requested.variant_id = st.variant_id
    JOIN public.inventory_locations AS loc
      ON loc.id = st.location_id
     AND loc.is_active = true
     AND loc.code IN ('CENTRAL-WH', 'MAIN-STORE')
    ORDER BY st.location_id, st.variant_id
    FOR UPDATE OF st;

    -- One location must be able to fulfill the entire order. Warehouse first.
    SELECT loc.id, loc.code
    INTO v_location_id, v_location_code
    FROM public.inventory_locations AS loc
    WHERE loc.is_active = true
      AND loc.code IN ('CENTRAL-WH', 'MAIN-STORE')
      AND NOT EXISTS (
          SELECT 1
          FROM (
              SELECT (e.value->>'variant_id')::bigint AS variant_id,
                     SUM((e.value->>'quantity')::bigint)::bigint AS quantity
              FROM jsonb_array_elements(p_items) AS e(value)
              GROUP BY (e.value->>'variant_id')::bigint
          ) AS requested
          LEFT JOIN public.inventory_stock AS st
            ON st.variant_id = requested.variant_id
           AND st.location_id = loc.id
          WHERE st.variant_id IS NULL
             OR st.quantity_on_hand - st.quantity_reserved < requested.quantity
      )
    ORDER BY CASE loc.code WHEN 'CENTRAL-WH' THEN 1 WHEN 'MAIN-STORE' THEN 2 ELSE 3 END
    LIMIT 1;

    IF v_location_id IS NULL THEN
        RAISE EXCEPTION 'Insufficient stock to fulfill the complete order from one location.';
    END IF;

    v_order_number := public.generate_online_order_number();

    INSERT INTO public.sales (
        customer_id, order_number, status, payment_method, payment_status,
        subtotal, discount, total_amount, sales_channel, fulfillment_method,
        shipping_address, delivery_fee, tax_rate, tax_amount
    ) VALUES (
        p_customer_id, v_order_number, 'Pending', p_payment_method, 'Unpaid',
        v_subtotal, v_discount_amount, v_total_amount, 'Online', p_fulfillment_method,
        CASE WHEN p_fulfillment_method = 'Delivery' THEN btrim(p_shipping_address) ELSE NULL END,
        v_delivery_fee, v_tax_rate, v_tax_amount
    ) RETURNING id INTO v_sale_id;

    -- Insert one sale line per distinct variant and its corresponding active
    -- inventory reservation. Unit price is read from the locked DB row.
    WITH requested AS (
        SELECT (e.value->>'variant_id')::bigint AS variant_id,
               SUM((e.value->>'quantity')::bigint)::integer AS quantity
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
    ), inserted AS (
        INSERT INTO public.sale_items (sale_id, variant_id, quantity, unit_price, subtotal)
        SELECT v_sale_id, requested.variant_id, requested.quantity,
               pv.price, ROUND(pv.price * requested.quantity, 2)
        FROM requested
        JOIN public.product_variants AS pv ON pv.id = requested.variant_id
        ORDER BY requested.variant_id
        RETURNING id, sale_id, variant_id, quantity
    )
    INSERT INTO public.inventory_reservations (
        sale_id, sale_item_id, variant_id, location_id, quantity, status, expires_at
    )
    SELECT inserted.sale_id, inserted.id, inserted.variant_id,
           v_location_id, inserted.quantity, 'Active', v_payment_expires_at
    FROM inserted;

    -- Recheck available quantity in the UPDATE itself. If any row cannot be
    -- updated, the exception rolls back the entire checkout transaction.
    UPDATE public.inventory_stock AS st
    SET quantity_reserved = st.quantity_reserved + requested.quantity,
        updated_at = now()
    FROM (
        SELECT (e.value->>'variant_id')::bigint AS variant_id,
               SUM((e.value->>'quantity')::bigint)::integer AS quantity
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
    ) AS requested
    WHERE st.variant_id = requested.variant_id
      AND st.location_id = v_location_id
      AND st.quantity_on_hand - st.quantity_reserved >= requested.quantity;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;
    IF v_updated_count <> v_distinct_item_count THEN
        RAISE EXCEPTION 'Stock changed during checkout. Please refresh the cart and try again.';
    END IF;

    IF p_payment_method = 'COD' THEN
        v_provider := 'Cash on Delivery';
    ELSIF p_payment_method = 'Cash' THEN
        v_provider := 'Pay at Store';
    ELSE
        v_provider := NULL;
    END IF;

    IF v_total_amount > 0 THEN
        INSERT INTO public.payment_transactions (
            sale_id, payment_method, provider, amount, status, expires_at
        ) VALUES (
            v_sale_id, p_payment_method, v_provider, v_total_amount, 'Pending', v_payment_expires_at
        );
    ELSE
        -- No money is due. This is not a payment transaction; the order is
        -- treated as settled because the payable balance is exactly zero.
        UPDATE public.sales SET payment_status = 'Paid' WHERE id = v_sale_id;
    END IF;

    IF p_discount_code_id IS NOT NULL THEN
        v_redemption_id := public.reserve_discount_redemption(
            p_discount_code_id, v_sale_id, p_customer_id, v_payment_expires_at
        );
        IF v_total_amount = 0 THEN
            PERFORM public.finalize_discount_redemption(v_sale_id, 'Redeemed');
        END IF;
    END IF;

    IF v_location_code = 'CENTRAL-WH' THEN
        v_fulfillment_status := 'Ready to Pick & Pack';
    ELSE
        v_fulfillment_status := 'Pending Store Acceptance';
    END IF;

    INSERT INTO public.order_fulfillments (
        sale_id, location_id, fulfillment_method, status
    ) VALUES (
        v_sale_id, v_location_id, p_fulfillment_method, v_fulfillment_status
    ) RETURNING id INTO v_fulfillment_id;

    INSERT INTO public.order_fulfillment_history (
        fulfillment_id, previous_location_id, new_location_id,
        previous_status, new_status, event_type, notes
    ) VALUES
    (
        v_fulfillment_id, NULL, v_location_id,
        NULL, v_fulfillment_status, 'Created',
        'Online order fulfillment created.'
    ),
    (
        v_fulfillment_id, NULL, v_location_id,
        NULL, v_fulfillment_status, 'Location Assigned',
        'Automatic location selection.'
    );

    RETURN jsonb_build_object(
        'message', 'Online order created successfully.',
        'sale_id', v_sale_id,
        'order_number', v_order_number,
        'fulfillment_id', v_fulfillment_id,
        'location_id', v_location_id,
        'fulfillment_status', v_fulfillment_status,
        'subtotal', v_subtotal,
        'discount', v_discount_amount,
        'delivery_fee', v_delivery_fee,
        'tax_rate', v_tax_rate,
        'tax_amount', v_tax_amount,
        'total_amount', v_total_amount,
        'payment_method', p_payment_method,
        'payment_expires_at', v_payment_expires_at
    );
END;
$_$;


--
-- TOC entry 608 (class 1255 OID 18707)
-- Name: create_pos_sale(bigint, bigint, jsonb, text, numeric, bigint, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_pos_sale(p_staff_id bigint, p_location_id bigint, p_items jsonb, p_payment_method text, p_amount_tendered numeric DEFAULT NULL::numeric, p_customer_id bigint DEFAULT NULL::bigint, p_reference_number text DEFAULT NULL::text, p_notes text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $_$
DECLARE
    v_settings public.business_settings%ROWTYPE;
    v_staff public.staff%ROWTYPE;
    v_location public.inventory_locations%ROWTYPE;
    v_sale_id bigint;
    v_sale_item_id bigint;
    v_receipt_number text;
    v_subtotal numeric(12,2);
    v_tax_amount numeric(12,2);
    v_total numeric(12,2);
    v_change numeric(12,2) := 0;
    v_tax_rate numeric(5,4);
    v_item record;
    v_layer record;
    v_remaining integer;
    v_take integer;
    v_layer_total bigint;
    v_updated_count integer;
BEGIN
    -- 1. Validate required arguments.
    IF p_staff_id IS NULL OR p_location_id IS NULL THEN
        RAISE EXCEPTION 'Staff and location are required.';
    END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'The cart must contain a JSON array.';
    END IF;

    IF jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'The cart must contain at least one item.';
    END IF;

    IF p_payment_method IS NULL OR p_payment_method NOT IN (
        'Cash', 'Card', 'E-wallet',
        'Bank Transfer', 'QR Payment', 'Other'
    ) THEN
        RAISE EXCEPTION 'Invalid POS payment method.';
    END IF;

    -- 2. Validate cart item structure.
    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS e(value)
        WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'object'
           OR NOT (e.value ? 'variant_id')
           OR NOT (e.value ? 'quantity')
           OR jsonb_typeof(e.value->'variant_id') IS DISTINCT FROM 'number'
           OR jsonb_typeof(e.value->'quantity') IS DISTINCT FROM 'number'
           OR (e.value->>'variant_id') !~ '^[1-9][0-9]*$'
           OR (e.value->>'quantity') !~ '^[1-9][0-9]*$'
           OR length(e.value->>'variant_id') > 18
           OR length(e.value->>'quantity') > 9
    ) THEN
        RAISE EXCEPTION 'Each item must contain a positive variant ID and quantity.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
        HAVING SUM((e.value->>'quantity')::numeric) > 2147483647
    ) THEN
        RAISE EXCEPTION 'Requested quantity is too large.';
    END IF;

    -- 3. Validate staff and location.
    SELECT * INTO v_staff
    FROM public.staff
    WHERE id = p_staff_id
      AND is_active = true
      AND role IN ('Admin', 'Manager', 'Sales Staff')
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Staff account is inactive or unauthorized for POS.';
    END IF;

    SELECT * INTO v_location
    FROM public.inventory_locations
    WHERE id = p_location_id
      AND is_active = true
      AND location_type = 'Store'
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Selected store location is unavailable.';
    END IF;

    IF p_customer_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1 FROM public.customers
           WHERE id = p_customer_id
       ) THEN
        RAISE EXCEPTION 'Customer record not found.';
    END IF;

    -- 4. Load configured tax rate.
    SELECT * INTO v_settings
    FROM public.business_settings
    WHERE is_active = true
    FOR SHARE;

    IF NOT FOUND OR v_settings.tax_rate IS NULL THEN
        RAISE EXCEPTION 'Business tax rate must be configured before POS sales.';
    END IF;

    v_tax_rate := v_settings.tax_rate;

    -- 5. Lock and validate active products and variants.
    PERFORM pv.id
    FROM public.product_variants AS pv
    JOIN public.products AS p ON p.id = pv.product_id
    JOIN (
        SELECT (e.value->>'variant_id')::bigint AS variant_id
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
    ) AS requested ON requested.variant_id = pv.id
    WHERE pv.is_active = true
      AND p.is_active = true
    ORDER BY pv.id
    FOR SHARE OF pv, p;

    IF EXISTS (
        SELECT 1
        FROM (
            SELECT (e.value->>'variant_id')::bigint AS variant_id
            FROM jsonb_array_elements(p_items) AS e(value)
            GROUP BY (e.value->>'variant_id')::bigint
        ) AS requested
        LEFT JOIN public.product_variants AS pv
            ON pv.id = requested.variant_id
        LEFT JOIN public.products AS p
            ON p.id = pv.product_id
        WHERE pv.id IS NULL
           OR pv.is_active IS DISTINCT FROM true
           OR p.id IS NULL
           OR p.is_active IS DISTINCT FROM true
           OR pv.price IS NULL
           OR pv.price < 0
    ) THEN
        RAISE EXCEPTION 'One or more products are unavailable.';
    END IF;

    -- 6. Lock stock rows in a stable order.
    PERFORM st.variant_id
    FROM public.inventory_stock AS st
    JOIN (
        SELECT (e.value->>'variant_id')::bigint AS variant_id
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
    ) AS requested ON requested.variant_id = st.variant_id
    WHERE st.location_id = p_location_id
    ORDER BY st.variant_id
    FOR UPDATE OF st;

    -- 7. Validate available stock and FIFO cost coverage.
    FOR v_item IN
        SELECT
            (e.value->>'variant_id')::bigint AS variant_id,
            SUM((e.value->>'quantity')::bigint)::integer AS quantity
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
        ORDER BY (e.value->>'variant_id')::bigint
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM public.inventory_stock
            WHERE variant_id = v_item.variant_id
              AND location_id = p_location_id
              AND quantity_on_hand - quantity_reserved >= v_item.quantity
        ) THEN
            RAISE EXCEPTION 'Insufficient stock for variant %.', v_item.variant_id;
        END IF;

        SELECT COALESCE(SUM(quantity_remaining), 0)
        INTO v_layer_total
        FROM public.inventory_cost_layers
        WHERE variant_id = v_item.variant_id
          AND location_id = p_location_id;

        IF v_layer_total < v_item.quantity THEN
            RAISE EXCEPTION
                'Insufficient FIFO cost-layer quantity for variant %.',
                v_item.variant_id;
        END IF;
    END LOOP;

    -- 8. Calculate subtotal from database prices.
    SELECT ROUND(
        SUM(ROUND(pv.price * requested.quantity, 2)),
        2
    )
    INTO v_subtotal
    FROM (
        SELECT
            (e.value->>'variant_id')::bigint AS variant_id,
            SUM((e.value->>'quantity')::bigint)::bigint AS quantity
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
    ) AS requested
    JOIN public.product_variants AS pv
        ON pv.id = requested.variant_id;

    -- POS product prices are tax-exclusive. Calculate tax on the subtotal
    -- and add it to determine the amount payable by the customer.
    v_tax_amount := ROUND(v_subtotal * v_tax_rate, 2);
    v_total := v_subtotal + v_tax_amount;

    -- 9. Validate payment and calculate change.
    IF p_payment_method = 'Cash' THEN
        IF p_amount_tendered IS NULL
           OR p_amount_tendered < v_total THEN
            RAISE EXCEPTION 'Cash tendered is insufficient.';
        END IF;

        v_change := p_amount_tendered - v_total;
    ELSIF p_amount_tendered IS NOT NULL
          AND p_amount_tendered <> v_total THEN
        RAISE EXCEPTION 'Non-cash payment must match the sale total.';
    END IF;

    IF v_total <= 0 THEN
        RAISE EXCEPTION 'Sale total must be greater than zero.';
    END IF;

    -- 10. Generate receipt number and create completed sale.
    v_receipt_number := public.generate_pos_receipt_number();

    INSERT INTO public.sales (
        customer_id,
        order_number,
        status,
        payment_method,
        payment_status,
        subtotal,
        discount,
        total_amount,
        sales_channel,
        delivery_fee,
        tax_rate,
        tax_amount,
        created_by,
        notes
    )
    VALUES (
        p_customer_id,
        v_receipt_number,
        'Completed',
        p_payment_method,
        'Paid',
        v_subtotal,
        0,
        v_total,
        'Walk-in',
        0,
        v_tax_rate,
        v_tax_amount,
        p_staff_id,
        p_notes
    )
    RETURNING id INTO v_sale_id;

    -- 11. Create sale items using database prices.
    INSERT INTO public.sale_items (
        sale_id,
        variant_id,
        quantity,
        unit_price,
        subtotal
    )
    SELECT
        v_sale_id,
        requested.variant_id,
        requested.quantity,
        pv.price,
        ROUND(pv.price * requested.quantity, 2)
    FROM (
        SELECT
            (e.value->>'variant_id')::bigint AS variant_id,
            SUM((e.value->>'quantity')::bigint)::integer AS quantity
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
    ) AS requested
    JOIN public.product_variants AS pv
        ON pv.id = requested.variant_id;

    -- 12. Deduct stock and record inventory movements.
    FOR v_item IN
        SELECT
            (e.value->>'variant_id')::bigint AS variant_id,
            SUM((e.value->>'quantity')::bigint)::integer AS quantity
        FROM jsonb_array_elements(p_items) AS e(value)
        GROUP BY (e.value->>'variant_id')::bigint
        ORDER BY (e.value->>'variant_id')::bigint
    LOOP
        UPDATE public.inventory_stock
        SET quantity_on_hand = quantity_on_hand - v_item.quantity,
            updated_at = now()
        WHERE variant_id = v_item.variant_id
          AND location_id = p_location_id
          AND quantity_on_hand - quantity_reserved >= v_item.quantity;

        GET DIAGNOSTICS v_updated_count = ROW_COUNT;

        IF v_updated_count <> 1 THEN
            RAISE EXCEPTION 'Stock changed during POS transaction.';
        END IF;

        INSERT INTO public.inventory_movements (
            variant_id,
            location_id,
            movement_type,
            quantity_change,
            reference_type,
            reference_id,
            notes,
            performed_by
        )
        VALUES (
            v_item.variant_id,
            p_location_id,
            'Sale',
            -v_item.quantity,
            'Sale',
            v_sale_id,
            'POS sale ' || v_receipt_number,
            p_staff_id
        );

        -- 13. Find the corresponding sale item.
        SELECT id
        INTO v_sale_item_id
        FROM public.sale_items
        WHERE sale_id = v_sale_id
          AND variant_id = v_item.variant_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Sale item record not found for variant %.',
                v_item.variant_id;
        END IF;

        -- 14. Consume FIFO cost layers and record allocations.
        v_remaining := v_item.quantity;

        FOR v_layer IN
            SELECT
                id,
                quantity_remaining,
                unit_cost
            FROM public.inventory_cost_layers
            WHERE variant_id = v_item.variant_id
              AND location_id = p_location_id
              AND quantity_remaining > 0
            ORDER BY received_at, id
            FOR UPDATE
        LOOP
            EXIT WHEN v_remaining <= 0;

            v_take := LEAST(
                v_remaining,
                v_layer.quantity_remaining
            );

            -- Record the original cost allocation.
            INSERT INTO public.sale_item_cost_layers (
                sale_item_id,
                cost_layer_id,
                quantity,
                unit_cost
            )
            VALUES (
                v_sale_item_id,
                v_layer.id,
                v_take,
                v_layer.unit_cost
            );

            -- Reduce the original FIFO layer.
            UPDATE public.inventory_cost_layers
            SET quantity_remaining = quantity_remaining - v_take
            WHERE id = v_layer.id;

            v_remaining := v_remaining - v_take;
        END LOOP;

        IF v_remaining > 0 THEN
            RAISE EXCEPTION 'FIFO cost-layer consumption failed.';
        END IF;
    END LOOP;

    -- 15. Record successful payment.
    INSERT INTO public.payment_transactions (
        sale_id,
        payment_method,
        provider,
        amount,
        status,
        reference_number,
        paid_at,
        recorded_by
    )
    VALUES (
        v_sale_id,
        p_payment_method,
        'POS',
        v_total,
        'Successful',
        p_reference_number,
        now(),
        p_staff_id
    );

    RETURN jsonb_build_object(
        'message', 'POS sale completed successfully.',
        'sale_id', v_sale_id,
        'receipt_number', v_receipt_number,
        'subtotal', v_subtotal,
        'tax_rate', v_tax_rate,
        'tax_amount', v_tax_amount,
        'total_amount', v_total,
        'payment_method', p_payment_method,
        'change_due', v_change
    );
END;
$_$;


--
-- TOC entry 596 (class 1255 OID 18236)
-- Name: create_product(bigint, bigint, text, text, text, text, text[], bigint[], jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_product(p_department_id bigint, p_brand_id bigint, p_name text, p_slug text, p_description text, p_image_url text, p_audiences text[], p_activity_ids bigint[], p_variants jsonb) RETURNS bigint
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
    v_product_id bigint;
begin

    -- 1. Validate required product information.
    if p_name is null or trim(p_name) = '' then
        raise exception 'Product name is required.';
    end if;

    if p_slug is null or trim(p_slug) = '' then
        raise exception 'Product slug is required.';
    end if;

    -- 2. Validate department.
    if not exists (
        select 1
        from public.departments
        where id = p_department_id
    ) then
        raise exception 'Invalid department.';
    end if;

    -- 3. Validate optional brand.
    if p_brand_id is not null and not exists (
        select 1
        from public.brands
        where id = p_brand_id
    ) then
        raise exception 'Invalid brand.';
    end if;

    -- 4. Validate audiences.
    if p_audiences is null or cardinality(p_audiences) = 0 then
        raise exception 'At least one audience is required.';
    end if;

    if exists (
        select 1
        from unnest(p_audiences) as item(value)
        where value is null
           or value not in ('Men', 'Women', 'Kids', 'Unisex')
    ) then
        raise exception 'Invalid product audience.';
    end if;

    if cardinality(p_audiences) <> (
        select count(distinct value)
        from unnest(p_audiences) as item(value)
    ) then
        raise exception 'Duplicate audiences are not allowed.';
    end if;

    -- 5. Validate activity IDs.
    if p_activity_ids is null or cardinality(p_activity_ids) = 0 then
        raise exception 'At least one activity is required.';
    end if;

    if cardinality(p_activity_ids) <> (
        select count(distinct activity_id)
        from unnest(p_activity_ids) as item(activity_id)
    ) then
        raise exception 'Duplicate activity IDs are not allowed.';
    end if;

    if (
        select count(*)
        from public.activities
        where id = any(p_activity_ids)
    ) <> cardinality(p_activity_ids) then
        raise exception 'One or more activity IDs are invalid.';
    end if;

    -- 6. Validate variants.
    if p_variants is null
       or jsonb_typeof(p_variants) is distinct from 'array' then
        raise exception 'Variants must be provided as a JSON array.';
    end if;

    if jsonb_array_length(p_variants) = 0 then
        raise exception 'At least one product variant is required.';
    end if;

    -- 7. Every variant must be a JSON object.
    if exists (
        select 1
        from jsonb_array_elements(p_variants) as item(value)
        where jsonb_typeof(value) is distinct from 'object'
    ) then
        raise exception 'Each variant must be an object.';
    end if;

    -- 8. Validate variant SKUs.
    if exists (
        select 1
        from jsonb_array_elements(p_variants) as item(value)
        where jsonb_typeof(value -> 'sku') is distinct from 'string'
           or nullif(trim(value ->> 'sku'), '') is null
           or length(value ->> 'sku') > 100
    ) then
        raise exception 'Every variant must have a valid SKU (maximum 100 characters).';
    end if;

    -- 9. Validate variant prices.
    if exists (
        select 1
        from jsonb_array_elements(p_variants) as item(value)
        where case
            when jsonb_typeof(value -> 'price') = 'number'
            then (value ->> 'price')::numeric < 0
            else true
        end
    ) then
        raise exception 'Every variant must have a non-negative numeric price.';
    end if;

    -- 10. Validate stock quantities.
    if exists (
        select 1
        from jsonb_array_elements(p_variants) as item(value)
        where case
            when value ? 'stock_quantity' then
                case
                    when jsonb_typeof(value -> 'stock_quantity') = 'number'
                    then
                        (value ->> 'stock_quantity')::numeric < 0
                        or (value ->> 'stock_quantity')::numeric
                           <> trunc((value ->> 'stock_quantity')::numeric)
                        or (value ->> 'stock_quantity')::numeric > 2147483647
                    else true
                end
            else false
        end
    ) then
        raise exception 'Stock quantity must be a non-negative integer.';
    end if;

    -- 11. Validate optional variant attributes.
    if exists (
        select 1
        from jsonb_array_elements(p_variants) as item(value)
        where value ? 'attributes'
          and value -> 'attributes' <> 'null'::jsonb
          and jsonb_typeof(value -> 'attributes') is distinct from 'object'
    ) then
        raise exception 'Variant attributes must be a JSON object.';
    end if;

    -- 12. Reject duplicate SKUs within submitted variants.
    if (
        select count(*)
        from jsonb_array_elements(p_variants)
    ) <> (
        select count(distinct value ->> 'sku')
        from jsonb_array_elements(p_variants) as item(value)
    ) then
        raise exception 'Duplicate SKUs are not allowed.';
    end if;

    -- 13. Reject SKUs already used by another variant.
    if exists (
        select 1
        from public.product_variants pv
        join jsonb_array_elements(p_variants) as item(value)
            on pv.sku = item.value ->> 'sku'
    ) then
        raise exception 'One or more SKUs already exist.';
    end if;

    -- 14. Create the main product record.
    insert into public.products (
        department_id,
        brand_id,
        name,
        slug,
        description,
        image_url
    )
    values (
        p_department_id,
        p_brand_id,
        trim(p_name),
        trim(p_slug),
        p_description,
        p_image_url
    )
    returning id into v_product_id;

    -- 15. Save product audiences.
    insert into public.product_audiences (
        product_id,
        audience
    )
    select
        v_product_id,
        audience
    from unnest(p_audiences) as item(audience);

    -- 16. Save product activities.
    insert into public.product_activities (
        product_id,
        activity_id
    )
    select
        v_product_id,
        activity_id
    from unnest(p_activity_ids) as item(activity_id);

    -- 17. Save product variants, including attributes.
    insert into public.product_variants (
        product_id,
        sku,
        size,
        color,
        material,
        price,
        stock_quantity,
        attributes
    )
    select
        v_product_id,
        trim(item.value ->> 'sku'),
        nullif(trim(item.value ->> 'size'), ''),
        nullif(trim(item.value ->> 'color'), ''),
        nullif(trim(item.value ->> 'material'), ''),
        (item.value ->> 'price')::numeric,
        coalesce((item.value ->> 'stock_quantity')::integer, 0),
        coalesce(
            nullif(item.value -> 'attributes', 'null'::jsonb),
            '{}'::jsonb
        )
    from jsonb_array_elements(p_variants) as item(value);

    -- 18. Return the newly created product ID.
    return v_product_id;

end;
$$;


--
-- TOC entry 635 (class 1255 OID 19258)
-- Name: create_purchase(bigint, date, text, jsonb, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_purchase(p_supplier_id bigint, p_purchase_date date, p_notes text, p_items jsonb, p_staff_id bigint) RETURNS bigint
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_purchase_id bigint;
    v_item jsonb;
BEGIN
    IF p_staff_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.staff
        WHERE id = p_staff_id
          AND is_active IS TRUE
          AND role IN ('Admin', 'Manager', 'Inventory Staff')
    ) THEN
        RAISE EXCEPTION 'An active authorized staff member is required.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.suppliers
        WHERE id = p_supplier_id AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Supplier does not exist or is inactive.';
    END IF;

    IF p_items IS NULL
       OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'At least one purchase item is required.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS x(value)
        WHERE jsonb_typeof(x.value) IS DISTINCT FROM 'object'
    ) THEN
        RAISE EXCEPTION 'Every purchase item must be an object.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS x(value)
        WHERE jsonb_typeof(x.value -> 'variant_id') IS DISTINCT FROM 'number'
           OR jsonb_typeof(x.value -> 'quantity') IS DISTINCT FROM 'number'
           OR jsonb_typeof(x.value -> 'unit_cost') IS DISTINCT FROM 'number'
           OR (x.value ->> 'variant_id')::numeric <= 0
           OR (x.value ->> 'variant_id')::numeric <> trunc((x.value ->> 'variant_id')::numeric)
           OR (x.value ->> 'quantity')::numeric <= 0
           OR (x.value ->> 'quantity')::numeric <> trunc((x.value ->> 'quantity')::numeric)
           OR (x.value ->> 'unit_cost')::numeric < 0
    ) THEN
        RAISE EXCEPTION 'Invalid purchase item values.';
    END IF;

    IF (
        SELECT count(*) <> count(DISTINCT (x.value ->> 'variant_id'))
        FROM jsonb_array_elements(p_items) AS x(value)
    ) THEN
        RAISE EXCEPTION 'Duplicate product variants are not allowed.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS x(value)
        LEFT JOIN public.product_variants v
          ON v.id = (x.value ->> 'variant_id')::bigint
        WHERE v.id IS NULL OR v.is_active IS NOT TRUE
    ) THEN
        RAISE EXCEPTION 'A product variant does not exist or is inactive.';
    END IF;

    INSERT INTO public.purchases (
        supplier_id,
        purchase_number,
        purchase_date,
        status,
        notes,
        created_by,
        updated_by
    )
    VALUES (
        p_supplier_id,
        'PO-' || to_char(CURRENT_DATE, 'YYYYMMDD') || '-' ||
            lpad(nextval('public.purchase_number_seq')::text, 6, '0'),
        COALESCE(p_purchase_date, CURRENT_DATE),
        'Draft',
        p_notes,
        p_staff_id,
        p_staff_id
    )
    RETURNING id INTO v_purchase_id;

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
    LOOP
        INSERT INTO public.purchase_items (
            purchase_id,
            variant_id,
            quantity,
            unit_cost
        )
        VALUES (
            v_purchase_id,
            (v_item ->> 'variant_id')::bigint,
            (v_item ->> 'quantity')::integer,
            (v_item ->> 'unit_cost')::numeric
        );
    END LOOP;

    RETURN v_purchase_id;
END;
$$;


--
-- TOC entry 611 (class 1255 OID 18884)
-- Name: create_return_request(bigint, jsonb, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_return_request(p_sale_id bigint, p_items jsonb, p_reason text DEFAULT NULL::text, p_notes text DEFAULT NULL::text) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_return_id bigint;
    v_return_number text;
    v_item jsonb;
    v_sale_status text;
    v_payment_status text;
    v_sale_item_id bigint;
    v_quantity integer;
BEGIN
    -- Validate required inputs
    IF p_sale_id IS NULL OR p_sale_id <= 0 THEN
        RAISE EXCEPTION 'A valid sale ID is required.';
    END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'At least one return item is required.';
    END IF;

    -- Lock and validate original sale
    SELECT status, payment_status
    INTO v_sale_status, v_payment_status
    FROM public.sales
    WHERE id = p_sale_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Sale not found.';
    END IF;

    IF v_sale_status <> 'Completed' THEN
        RAISE EXCEPTION 'Only completed sales can be returned.';
    END IF;

    IF v_payment_status <> 'Paid' THEN
        RAISE EXCEPTION 'Only fully paid sales can be returned.';
    END IF;

    -- Generate unique return number
    v_return_number :=
        'RET-' ||
        to_char(clock_timestamp(), 'YYYYMMDD') ||
        '-' ||
        lpad(
            nextval('public.return_number_seq'::regclass)::text,
            6,
            '0'
        );

    -- Create return header
    INSERT INTO public.returns (
        sale_id,
        return_number,
        reason,
        notes
    )
    VALUES (
        p_sale_id,
        v_return_number,
        p_reason,
        p_notes
    )
    RETURNING id INTO v_return_id;

    -- Create return items
    FOR v_item IN
        SELECT value
        FROM jsonb_array_elements(p_items)
    LOOP
        IF jsonb_typeof(v_item) <> 'object' THEN
            RAISE EXCEPTION 'Each return item must be an object.';
        END IF;

        IF jsonb_typeof(v_item -> 'sale_item_id')
            IS DISTINCT FROM 'number'
           OR jsonb_typeof(v_item -> 'quantity')
            IS DISTINCT FROM 'number' THEN
            RAISE EXCEPTION
                'Each item requires numeric sale_item_id and quantity.';
        END IF;

        v_sale_item_id := (v_item ->> 'sale_item_id')::bigint;
        v_quantity := (v_item ->> 'quantity')::integer;

        IF v_sale_item_id <= 0 OR v_quantity <= 0 THEN
            RAISE EXCEPTION
                'Sale item ID and quantity must be positive.';
        END IF;

        -- Insert invokes the existing validation trigger
        INSERT INTO public.return_items (
            return_id,
            sale_item_id,
            quantity
        )
        VALUES (
            v_return_id,
            v_sale_item_id,
            v_quantity
        );
    END LOOP;

    RETURN v_return_id;
END;
$$;


--
-- TOC entry 619 (class 1255 OID 19166)
-- Name: create_supplier_return_claim(bigint, bigint, text, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_supplier_return_claim(p_disposition_id bigint, p_supplier_id bigint, p_claim_type text, p_claim_amount numeric DEFAULT NULL::numeric) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_claim_id bigint;
    v_claim_number text;
BEGIN
    IF p_supplier_id IS NULL THEN
        RAISE EXCEPTION 'Supplier is required.';
    END IF;

    IF p_claim_type NOT IN ('Replacement', 'Credit Memo') THEN
        RAISE EXCEPTION 'Invalid supplier claim type.';
    END IF;

    IF p_claim_amount IS NOT NULL AND p_claim_amount <= 0 THEN
        RAISE EXCEPTION 'Claim amount must be greater than zero.';
    END IF;

    IF p_claim_type = 'Credit Memo'
       AND p_claim_amount IS NULL THEN
        RAISE EXCEPTION 'Credit Memo claims require an amount.';
    END IF;

    -- Validate and lock the eligible disposition.
    PERFORM 1
    FROM public.return_dispositions d
    JOIN public.return_inspections i
        ON i.id = d.inspection_id
    WHERE d.id = p_disposition_id
      AND d.disposition_type = 'Return to Vendor'
      AND i.grade = 'C'
      AND i.responsibility = 'Manufacturing Defect'
      AND i.return_eligibility = 'Eligible'
    FOR UPDATE OF d;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'A valid Grade C manufacturing-defect Return to Vendor disposition is required.';
    END IF;

    -- Verify that the selected supplier is an original source
    -- of the returned product, following FIFO transfer lineage.
    IF NOT EXISTS (
        WITH RECURSIVE cost_lineage AS (
            SELECT
                icl.id,
                icl.receipt_item_id,
                icl.source_cost_layer_id,
                0 AS depth
            FROM public.return_dispositions d
            JOIN public.return_inspections i
                ON i.id = d.inspection_id
            JOIN public.return_receipt_items rri
                ON rri.id = i.receipt_item_id
            JOIN public.return_items ri
                ON ri.id = rri.return_item_id
            JOIN public.sale_item_cost_layers sicl
                ON sicl.sale_item_id = ri.sale_item_id
            JOIN public.inventory_cost_layers icl
                ON icl.id = sicl.cost_layer_id
            WHERE d.id = p_disposition_id

            UNION ALL

            SELECT
                parent.id,
                parent.receipt_item_id,
                parent.source_cost_layer_id,
                child.depth + 1
            FROM cost_lineage child
            JOIN public.inventory_cost_layers parent
                ON parent.id = child.source_cost_layer_id
            WHERE child.receipt_item_id IS NULL
              AND child.depth < 100
        )
        SELECT 1
        FROM cost_lineage cl
        JOIN public.purchase_receipt_items pri
            ON pri.id = cl.receipt_item_id
        JOIN public.purchase_receipts pr
            ON pr.id = pri.receipt_id
        JOIN public.purchases p
            ON p.id = pr.purchase_id
        WHERE p.supplier_id = p_supplier_id
    ) THEN
        RAISE EXCEPTION
            'Selected supplier is not an original supplier of the returned product.';
    END IF;

    -- Create the claim only after all validations pass.
    INSERT INTO public.supplier_return_claims (
        disposition_id,
        supplier_id,
        claim_type,
        claim_amount,
        status
    )
    VALUES (
        p_disposition_id,
        p_supplier_id,
        p_claim_type,
        p_claim_amount,
        'Pending'
    )
    RETURNING id INTO v_claim_id;

    v_claim_number :=
        'SRC-' ||
        to_char(CURRENT_DATE, 'YYYYMMDD') ||
        '-' ||
        lpad(v_claim_id::text, 6, '0');

    UPDATE public.supplier_return_claims
    SET
        claim_number = v_claim_number,
        updated_at = now()
    WHERE id = v_claim_id;

    RETURN v_claim_id;
END;
$$;


--
-- TOC entry 626 (class 1255 OID 19173)
-- Name: expire_online_payment(bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.expire_online_payment(p_payment_transaction_id bigint) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_expires_at timestamptz;
    v_status text;
BEGIN
    SELECT expires_at, status
    INTO v_expires_at, v_status
    FROM public.payment_transactions
    WHERE id = p_payment_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment transaction not found.';
    END IF;

    IF v_status = 'Expired' THEN
        RETURN true;
    END IF;

    IF v_status <> 'Pending' THEN
        RETURN false;
    END IF;

    IF v_expires_at IS NULL OR v_expires_at > now() THEN
        RETURN false;
    END IF;

    RETURN public.release_online_order_payment(
        p_payment_transaction_id,
        'Expired'
    );
END;
$$;


--
-- TOC entry 625 (class 1255 OID 19172)
-- Name: fail_online_payment(bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fail_online_payment(p_payment_transaction_id bigint) RETURNS boolean
    LANGUAGE sql
    SET search_path TO ''
    AS $$
    SELECT public.release_online_order_payment(
        p_payment_transaction_id,
        'Failed'
    );
$$;


--
-- TOC entry 603 (class 1255 OID 18661)
-- Name: finalize_discount_redemption(bigint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.finalize_discount_redemption(p_sale_id bigint, p_new_status text) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_redemption public.discount_redemptions%ROWTYPE;
BEGIN
    IF p_new_status IS NULL OR p_new_status NOT IN ('Redeemed', 'Released') THEN
        RAISE EXCEPTION 'Invalid redemption status.';
    END IF;

    SELECT * INTO v_redemption
    FROM public.discount_redemptions
    WHERE sale_id = p_sale_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF v_redemption.status = p_new_status THEN
        RETURN true;
    END IF;

    IF v_redemption.status <> 'Reserved' THEN
        RAISE EXCEPTION 'Discount redemption is already finalized.';
    END IF;

    IF p_new_status = 'Redeemed'
       AND v_redemption.expires_at IS NOT NULL
       AND v_redemption.expires_at <= now() THEN
        RAISE EXCEPTION 'Discount reservation has expired.';
    END IF;

    UPDATE public.discount_redemptions
    SET status = p_new_status,
        redeemed_at = CASE WHEN p_new_status = 'Redeemed' THEN now() ELSE NULL END,
        released_at = CASE WHEN p_new_status = 'Released' THEN now() ELSE NULL END,
        expires_at = NULL
    WHERE id = v_redemption.id;

    RETURN true;
END;
$$;


--
-- TOC entry 605 (class 1255 OID 18689)
-- Name: generate_online_order_number(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.generate_online_order_number() RETURNS text
    LANGUAGE sql
    SET search_path TO ''
    AS $$
    SELECT 'PG-ON-' ||
           to_char(now() AT TIME ZONE 'Asia/Manila', 'YYYYMMDD') || '-' ||
           lpad(nextval('public.online_order_number_seq'::regclass)::text, 8, '0');
$$;


--
-- TOC entry 607 (class 1255 OID 18706)
-- Name: generate_pos_receipt_number(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.generate_pos_receipt_number() RETURNS text
    LANGUAGE sql
    SET search_path TO ''
    AS $$
    SELECT
        'PG-POS-' ||
        to_char(now() AT TIME ZONE 'Asia/Manila', 'YYYYMMDD') ||
        '-' ||
        lpad(
            nextval('public.pos_receipt_number_seq'::regclass)::text,
            8,
            '0'
        );
$$;


--
-- TOC entry 594 (class 1255 OID 18134)
-- Name: has_staff_role(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_staff_role(allowed_roles text[]) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.staff AS s
        WHERE s.auth_user_id = (SELECT auth.uid())
          AND s.is_active = true
          AND s.role = ANY(allowed_roles)
    );
$$;


--
-- TOC entry 599 (class 1255 OID 18298)
-- Name: initialize_location_inventory(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.initialize_location_inventory() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    IF NEW.is_active = true THEN
        INSERT INTO public.inventory_stock (
            variant_id,
            location_id,
            quantity_on_hand,
            quantity_reserved
        )
        SELECT
            variant.id,
            NEW.id,
            0,
            0
        FROM public.product_variants AS variant
        ON CONFLICT (variant_id, location_id) DO NOTHING;
    END IF;

    RETURN NEW;
END;
$$;


--
-- TOC entry 598 (class 1255 OID 18296)
-- Name: initialize_variant_inventory(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.initialize_variant_inventory() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    INSERT INTO public.inventory_stock (
        variant_id,
        location_id,
        quantity_on_hand,
        quantity_reserved
    )
    SELECT
        NEW.id,
        location.id,
        0,
        0
    FROM public.inventory_locations AS location
    WHERE location.is_active = true
    ON CONFLICT (variant_id, location_id) DO NOTHING;

    RETURN NEW;
END;
$$;


--
-- TOC entry 593 (class 1255 OID 18133)
-- Name: is_active_staff(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_active_staff() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.staff AS s
        WHERE s.auth_user_id = (SELECT auth.uid())
          AND s.is_active = true
    );
$$;


--
-- TOC entry 639 (class 1255 OID 19272)
-- Name: omnispace_set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.omnispace_set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
END;
$$;


--
-- TOC entry 595 (class 1255 OID 18135)
-- Name: owns_customer_record(bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owns_customer_record(target_customer_id bigint) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.customers AS c
        WHERE c.id = target_customer_id
          AND c.auth_user_id = (SELECT auth.uid())
    );
$$;


--
-- TOC entry 602 (class 1255 OID 18551)
-- Name: prevent_fulfillment_history_changes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_fulfillment_history_changes() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
    RAISE EXCEPTION 'Fulfillment history records cannot be changed or deleted.';
END;
$$;


--
-- TOC entry 600 (class 1255 OID 18399)
-- Name: prevent_receipt_history_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_receipt_history_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
    RAISE EXCEPTION
        'Purchase receiving history cannot be updated or deleted.';
END;
$$;


--
-- TOC entry 627 (class 1255 OID 19174)
-- Name: process_expired_online_payments(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.process_expired_online_payments(p_limit integer DEFAULT 100) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_payment_id bigint;
    v_processed integer := 0;
BEGIN
    IF p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 THEN
        RAISE EXCEPTION 'Batch limit must be between 1 and 1000.';
    END IF;

    FOR v_payment_id IN
        SELECT id
        FROM public.payment_transactions
        WHERE status = 'Pending'
          AND expires_at IS NOT NULL
          AND expires_at <= now()
        ORDER BY expires_at, id
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    LOOP
        IF public.expire_online_payment(v_payment_id) THEN
            v_processed := v_processed + 1;
        END IF;
    END LOOP;

    RETURN v_processed;
END;
$$;


--
-- TOC entry 631 (class 1255 OID 19215)
-- Name: process_order_cancellation(bigint, bigint, boolean, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.process_order_cancellation(p_cancellation_id bigint, p_processed_by bigint, p_approve boolean, p_refund_method text DEFAULT NULL::text, p_notes text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_cancellation public.order_cancellations%ROWTYPE;
    v_sale public.sales%ROWTYPE;
    v_fulfillment public.order_fulfillments%ROWTYPE;
    v_payment record;

    v_already_refunded numeric(12,2);
    v_remaining numeric(12,2);
    v_refund_count integer := 0;
BEGIN
    -- Validate staff
    IF NOT EXISTS (
        SELECT 1
        FROM public.staff
        WHERE id = p_processed_by
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Active staff account required.';
    END IF;

    SELECT *
    INTO v_cancellation
    FROM public.order_cancellations
    WHERE id = p_cancellation_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cancellation request not found.';
    END IF;

    IF v_cancellation.status <> 'Pending' THEN
        RAISE EXCEPTION 'Cancellation request has already been processed.';
    END IF;

    SELECT *
    INTO v_sale
    FROM public.sales
    WHERE id = v_cancellation.sale_id
    FOR UPDATE;

    IF v_sale.payment_status = 'Paid'
        AND NOT EXISTS (
            SELECT 1
            FROM public.payment_transactions
            WHERE sale_id = v_sale.id
              AND status = 'Successful'
        ) THEN
         RAISE EXCEPTION
              'Paid order has no successful payment transaction.';
    END IF;

    IF v_sale.payment_status = 'Unpaid'
        AND EXISTS (
            SELECT 1
            FROM public.payment_transactions
            WHERE sale_id = v_sale.id
              AND status = 'Successful'
        ) THEN
         RAISE EXCEPTION
              'Unpaid order contains a successful payment transaction.';
        END IF;

    IF NOT FOUND OR v_sale.status = 'Cancelled' THEN
        RAISE EXCEPTION 'Order cannot be cancelled.';
    END IF;

    IF NOT p_approve THEN
        UPDATE public.order_cancellations
        SET status = 'Rejected',
            processed_by = p_processed_by,
            processed_at = now(),
            notes = p_notes
        WHERE id = p_cancellation_id;

        RETURN jsonb_build_object(
            'success', true,
            'status', 'Rejected'
        );
    END IF;

    SELECT *
    INTO v_fulfillment
    FROM public.order_fulfillments
    WHERE sale_id = v_sale.id
    FOR UPDATE;

    IF NOT FOUND OR v_fulfillment.status NOT IN (
        'Pending Store Acceptance',
        'Ready to Pick & Pack'
    ) THEN
        RAISE EXCEPTION 'Order fulfillment can no longer be cancelled.';
    END IF;

    -- Paid orders require a refund method.
    IF v_sale.payment_status = 'Paid' THEN

        IF p_refund_method IS NULL
           OR p_refund_method NOT IN (
                'Cash',
                'Card',
                'E-wallet',
                'Bank Transfer',
                'QR Payment',
                'Over-the-Counter',
                'Other'
           ) THEN
            RAISE EXCEPTION 'A valid refund method is required.';
        END IF;

        -- Create one pending refund for each payment's
        -- remaining refundable amount.
        FOR v_payment IN
            SELECT *
            FROM public.payment_transactions
            WHERE sale_id = v_sale.id
              AND status = 'Successful'
            ORDER BY id
            FOR UPDATE
        LOOP

            SELECT COALESCE(SUM(amount), 0)
            INTO v_already_refunded
            FROM public.refund_transactions
            WHERE payment_transaction_id = v_payment.id
              AND status IN ('Pending', 'Successful');

            v_remaining :=
                v_payment.amount - v_already_refunded;

            IF v_remaining > 0 THEN
                INSERT INTO public.refund_transactions (
                    return_id,
                    cancellation_id,
                    payment_transaction_id,
                    amount,
                    refund_method,
                    status,
                    notes
                )
                VALUES (
                    NULL,
                    p_cancellation_id,
                    v_payment.id,
                    v_remaining,
                    p_refund_method,
                    'Pending',
                    'Cancellation refund awaiting actual payment return.'
                );

                v_refund_count := v_refund_count + 1;
            END IF;
        END LOOP;

        IF v_refund_count = 0 THEN
            RAISE EXCEPTION
                'No refundable payment balance remains.';
        END IF;

    ELSIF v_sale.payment_status <> 'Unpaid' THEN
        RAISE EXCEPTION 'Unsupported payment status for cancellation.';
    END IF;

    -- Mark remaining pending payment attempts as failed.
    UPDATE public.payment_transactions
    SET status = 'Failed',
        expires_at = NULL
    WHERE sale_id = v_sale.id
      AND status = 'Pending';

    -- Lock active inventory reservations.
    PERFORM id
    FROM public.inventory_reservations
    WHERE sale_id = v_sale.id
      AND status = 'Active'
    ORDER BY location_id, variant_id
    FOR UPDATE;

    -- Release reserved quantities.
    UPDATE public.inventory_stock AS stock
    SET quantity_reserved =
            stock.quantity_reserved - released.quantity,
        updated_at = now()
    FROM (
        SELECT
            location_id,
            variant_id,
            SUM(quantity)::integer AS quantity
        FROM public.inventory_reservations
        WHERE sale_id = v_sale.id
          AND status = 'Active'
        GROUP BY location_id, variant_id
    ) AS released
    WHERE stock.location_id = released.location_id
      AND stock.variant_id = released.variant_id
      AND stock.quantity_reserved >= released.quantity;

    -- Ensure no reservation could not be released.
    IF EXISTS (
        SELECT 1
        FROM (
            SELECT
                location_id,
                variant_id,
                SUM(quantity)::integer AS quantity
            FROM public.inventory_reservations
            WHERE sale_id = v_sale.id
              AND status = 'Active'
            GROUP BY location_id, variant_id
        ) AS released
        LEFT JOIN public.inventory_stock AS stock
          ON stock.location_id = released.location_id
         AND stock.variant_id = released.variant_id
        WHERE stock.variant_id IS NULL
           OR stock.quantity_reserved < released.quantity
    ) THEN
        RAISE EXCEPTION 'Unable to release reserved inventory.';
    END IF;

    UPDATE public.inventory_reservations
    SET status = 'Released',
        released_at = now()
    WHERE sale_id = v_sale.id
      AND status = 'Active';

    -- Release reserved discounts.
    PERFORM public.finalize_discount_redemption(
        v_sale.id,
        'Released'
    );

    -- Cancel the sale.
    UPDATE public.sales
    SET status = 'Cancelled'
    WHERE id = v_sale.id;

    -- Cancel fulfillment and preserve its history.
    UPDATE public.order_fulfillments
    SET status = 'Cancelled'
    WHERE id = v_fulfillment.id;

    INSERT INTO public.order_fulfillment_history (
        fulfillment_id,
        previous_location_id,
        new_location_id,
        previous_status,
        new_status,
        event_type,
        performed_by,
        notes
    )
    VALUES (
        v_fulfillment.id,
        v_fulfillment.location_id,
        v_fulfillment.location_id,
        v_fulfillment.status,
        'Cancelled',
        'Cancelled',
        p_processed_by,
        COALESCE(p_notes, 'Order cancellation approved.')
    );

    UPDATE public.order_cancellations
    SET status = CASE
            WHEN v_sale.payment_status = 'Unpaid'
                THEN 'Completed'
            ELSE 'Approved'
        END,
        processed_by = p_processed_by,
        processed_at = now(),
        notes = p_notes
    WHERE id = p_cancellation_id;

    RETURN jsonb_build_object(
        'success', true,
        'status',
            CASE
                WHEN v_sale.payment_status = 'Unpaid'
                    THEN 'Completed'
                ELSE 'Approved'
            END,
        'refunds_created', v_refund_count
    );
END;
$$;


--
-- TOC entry 618 (class 1255 OID 19162)
-- Name: process_return_disposition(bigint, text, bigint, bigint, numeric, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.process_return_disposition(p_inspection_id bigint, p_disposition_type text, p_location_id bigint, p_processed_by bigint, p_markdown_percentage numeric DEFAULT NULL::numeric, p_reason text DEFAULT NULL::text) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_inspection public.return_inspections%ROWTYPE;
    v_receipt_item public.return_receipt_items%ROWTYPE;
    v_receipt public.return_receipts%ROWTYPE;
    v_return_item public.return_items%ROWTYPE;
    v_return public.returns%ROWTYPE;

    v_sale_item public.sale_items%ROWTYPE;

    v_allocation record;
    v_original_layer public.inventory_cost_layers%ROWTYPE;

    v_disposition_id bigint;
    v_new_layer_id bigint;

    v_remaining integer;
    v_available integer;
    v_restore integer;

    v_condition text;
    v_ledger_type text;
    v_restock_sellable boolean := false;
    v_requires_location boolean := true;
BEGIN
    IF p_processed_by IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.staff
        WHERE id = p_processed_by
          AND is_active IS TRUE
          AND role IN ('Admin', 'Manager', 'Inventory Staff')
    ) THEN
        RAISE EXCEPTION 'An active authorized staff member is required.';
    END IF;

    -- Lock the inspection and its parent records.
    SELECT *
    INTO v_inspection
    FROM public.return_inspections
    WHERE id = p_inspection_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Return inspection not found.';
    END IF;

    SELECT *
    INTO v_receipt_item
    FROM public.return_receipt_items
    WHERE id = v_inspection.receipt_item_id
    FOR UPDATE;

    SELECT *
    INTO v_receipt
    FROM public.return_receipts
    WHERE id = v_receipt_item.receipt_id
    FOR UPDATE;

    SELECT *
    INTO v_return_item
    FROM public.return_items
    WHERE id = v_receipt_item.return_item_id
    FOR UPDATE;

    SELECT *
    INTO v_return
    FROM public.returns
    WHERE id = v_return_item.return_id
    FOR UPDATE;

    IF v_return.status <> 'Approved' THEN
        RAISE EXCEPTION
            'Return must be approved before inventory disposition.';
    END IF;

    IF v_return_item.disposition_processed_at IS NOT NULL THEN
        RAISE EXCEPTION
            'This returned item has already been dispositioned.';
    END IF;

    IF v_inspection.return_eligibility <> 'Eligible' THEN
        RAISE EXCEPTION
            'Only eligible returned items can be dispositioned.';
    END IF;

    IF p_disposition_type NOT IN (
        'Sellable',
        'Open-Box Clearance',
        'Rework',
        'Return to Vendor',
        'Write-Off',
        'Scrap',
        'Courier Damage Claim',
        'Quarantine'
    ) THEN
        RAISE EXCEPTION 'Invalid disposition type.';
    END IF;

    IF p_location_id IS NOT NULL
       AND NOT EXISTS (
            SELECT 1
            FROM public.inventory_locations
            WHERE id = p_location_id
              AND is_active = true
       ) THEN
        RAISE EXCEPTION
            'Destination location is inactive or does not exist.';
    END IF;

    IF p_disposition_type IN (
        'Sellable',
        'Open-Box Clearance',
        'Rework',
        'Return to Vendor',
        'Courier Damage Claim',
        'Quarantine'
    ) AND p_location_id IS NULL THEN
        RAISE EXCEPTION
            'A destination location is required for this disposition.';
    END IF;

    -- Grade-specific disposition validation.
    IF p_disposition_type = 'Sellable' THEN
        IF v_inspection.grade <> 'A' THEN
            RAISE EXCEPTION
                'Only Grade A items can return directly to sellable inventory.';
        END IF;

        v_condition := 'Sellable';
        v_ledger_type := 'Return Restock';
        v_restock_sellable := true;

    ELSIF p_disposition_type = 'Open-Box Clearance' THEN
        IF v_inspection.grade <> 'B' THEN
            RAISE EXCEPTION
                'Open-box clearance requires Grade B.';
        END IF;

        IF p_markdown_percentage IS NULL
           OR p_markdown_percentage < 15
           OR p_markdown_percentage > 40 THEN
            RAISE EXCEPTION
                'Clearance markdown must be between 15 and 40 percent.';
        END IF;

        v_condition := 'Clearance';
        v_ledger_type := 'Clearance Transfer';

    ELSIF p_disposition_type = 'Rework' THEN
        IF v_inspection.grade <> 'B' THEN
            RAISE EXCEPTION
                'Rework currently accepts Grade B items only.';
        END IF;

        v_condition := 'Rework';
        v_ledger_type := 'Rework Transfer';

    ELSIF p_disposition_type = 'Return to Vendor' THEN
        IF v_inspection.grade <> 'C'
           OR v_inspection.responsibility <> 'Manufacturing Defect' THEN
            RAISE EXCEPTION
                'RTV requires a Grade C manufacturing defect.';
        END IF;

        v_condition := 'Quarantine';
        v_ledger_type := 'Supplier Return';

    ELSIF p_disposition_type = 'Courier Damage Claim' THEN
        IF v_inspection.grade <> 'C'
           OR v_inspection.responsibility <> 'Courier Damage' THEN
            RAISE EXCEPTION
                'Courier damage claims require Grade C courier damage.';
        END IF;

        v_condition := 'Damaged';
        v_ledger_type := 'Return Receipt';

    ELSIF p_disposition_type = 'Quarantine' THEN
        IF v_inspection.grade <> 'C' THEN
            RAISE EXCEPTION
                'Quarantine disposition requires Grade C.';
        END IF;

        v_condition := 'Quarantine';
        v_ledger_type := 'Return Receipt';

    ELSIF p_disposition_type IN ('Write-Off', 'Scrap') THEN
        IF v_inspection.grade <> 'C' THEN
            RAISE EXCEPTION
                'Write-off and scrap require Grade C.';
        END IF;

        v_condition :=
            CASE
                WHEN p_disposition_type = 'Write-Off'
                    THEN 'Written Off'
                ELSE 'Damaged'
            END;

        v_ledger_type :=
            CASE
                WHEN p_disposition_type = 'Write-Off'
                    THEN 'Write-Off'
                ELSE 'Scrap'
            END;

        v_requires_location := false;
    END IF;

    -- Load the original sold item.
    SELECT *
    INTO v_sale_item
    FROM public.sale_items
    WHERE id = v_return_item.sale_item_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Original sale item not found.';
    END IF;

    INSERT INTO public.return_dispositions (
        inspection_id,
        disposition_type,
        destination_location_id,
        markdown_percentage,
        reason,
        processed_by
    )
    VALUES (
        p_inspection_id,
        p_disposition_type,
        p_location_id,
        p_markdown_percentage,
        p_reason,
        p_processed_by
    )
    RETURNING id INTO v_disposition_id;

    -- Restore FIFO lineage for physical inventory that remains
    -- in the business. Write-offs and scrap are not restored.
    IF p_disposition_type NOT IN ('Write-Off', 'Scrap') THEN

        v_remaining := v_return_item.quantity;

        FOR v_allocation IN
            SELECT
                sicl.id AS allocation_id,
                sicl.cost_layer_id,
                sicl.quantity AS allocated_quantity,
                sicl.unit_cost
            FROM public.sale_item_cost_layers sicl
            WHERE sicl.sale_item_id = v_return_item.sale_item_id
            ORDER BY sicl.cost_layer_id
            FOR UPDATE
        LOOP
            EXIT WHEN v_remaining <= 0;

            SELECT *
            INTO v_original_layer
            FROM public.inventory_cost_layers
            WHERE id = v_allocation.cost_layer_id
            FOR UPDATE;

            SELECT COALESCE(SUM(quantity), 0)
            INTO v_available
            FROM public.return_item_cost_layer_restorations
            WHERE sale_item_cost_layer_id = v_allocation.allocation_id;

            v_available :=
                v_allocation.allocated_quantity - v_available;

            IF v_available <= 0 THEN
                CONTINUE;
            END IF;

            v_restore := LEAST(v_remaining, v_available);

            INSERT INTO public.inventory_cost_layers (
                receipt_item_id,
                source_cost_layer_id,
                variant_id,
                location_id,
                quantity_received,
                quantity_remaining,
                unit_cost,
                received_at
            )
            VALUES (
                NULL,
                v_original_layer.id,
                v_original_layer.variant_id,
                p_location_id,
                v_restore,
                v_restore,
                v_allocation.unit_cost,
                now()
            )
            RETURNING id INTO v_new_layer_id;

            INSERT INTO public.return_item_cost_layer_restorations (
                return_item_id,
                sale_item_cost_layer_id,
                location_id,
                quantity,
                restored_cost_layer_id
            )
            VALUES (
                v_return_item.id,
                v_allocation.allocation_id,
                p_location_id,
                v_restore,
                v_new_layer_id
            );

            v_remaining := v_remaining - v_restore;
        END LOOP;

        IF v_remaining > 0 THEN
            RAISE EXCEPTION
                'Insufficient unreturned FIFO allocation quantity. Missing: %.',
                v_remaining;
        END IF;
    END IF;

    -- Grade A only enters ordinary POS sellable stock.
    IF v_restock_sellable THEN

        INSERT INTO public.inventory_stock (
            variant_id,
            location_id,
            quantity_on_hand,
            quantity_reserved,
            updated_at
        )
        VALUES (
            v_sale_item.variant_id,
            p_location_id,
            v_return_item.quantity,
            0,
            now()
        )
        ON CONFLICT (variant_id, location_id)
        DO UPDATE SET
            quantity_on_hand =
                public.inventory_stock.quantity_on_hand
                + EXCLUDED.quantity_on_hand,
            updated_at = now();

    ELSIF p_disposition_type NOT IN ('Write-Off', 'Scrap') THEN

        -- Clearance, rework, quarantine and damaged stock
        -- are segregated from ordinary POS availability.
        INSERT INTO public.return_condition_inventory_stock (
            variant_id,
            location_id,
            inventory_condition,
            quantity,
            updated_at
        )
        VALUES (
            v_sale_item.variant_id,
            p_location_id,
            v_condition,
            v_return_item.quantity,
            now()
        )
        ON CONFLICT (
            variant_id,
            location_id,
            inventory_condition
        )
        DO UPDATE SET
            quantity =
                public.return_condition_inventory_stock.quantity
                + EXCLUDED.quantity,
            updated_at = now();
    END IF;

    -- Record the disposition ledger entry.
    INSERT INTO public.return_disposition_ledger (
        disposition_id,
        variant_id,
        location_id,
        quantity,
        inventory_condition,
        movement_type,
        notes,
        recorded_by
    )
    VALUES (
        v_disposition_id,
        v_sale_item.variant_id,
        COALESCE(p_location_id, v_receipt.receiving_location_id),
        v_return_item.quantity,
        v_condition,
        v_ledger_type,
        p_reason,
        p_processed_by
    );

    -- Only sellable Grade A items increase ordinary inventory
    -- and receive a normal Customer Return movement.
    IF v_restock_sellable THEN
        INSERT INTO public.inventory_movements (
            variant_id,
            location_id,
            movement_type,
            quantity_change,
            reference_type,
            reference_id,
            notes,
            performed_by
        )
        VALUES (
            v_sale_item.variant_id,
            p_location_id,
            'Customer Return',
            v_return_item.quantity,
            'Return',
            v_return.id,
            'Grade A return restocked through inspection.',
            p_processed_by
        );
    END IF;

    UPDATE public.return_items
    SET
        condition = v_inspection.grade,
        restock = v_restock_sellable,
        restock_location_id =
            CASE WHEN v_restock_sellable THEN p_location_id ELSE NULL END,
        disposition_processed_at = now(),
        disposition_processed_by = p_processed_by
    WHERE id = v_return_item.id;

    -- Mark receipt complete after every received item is processed.
    IF NOT EXISTS (
        SELECT 1
        FROM public.return_receipt_items rri
        JOIN public.return_items ri
            ON ri.id = rri.return_item_id
        WHERE rri.receipt_id = v_receipt.id
          AND ri.disposition_processed_at IS NULL
    ) THEN
        UPDATE public.return_receipts
        SET status = 'Completed'
        WHERE id = v_receipt.id;
    END IF;

    -- Return completes only after disposition and successful refund.
    IF NOT EXISTS (
        SELECT 1
        FROM public.return_items
        WHERE return_id = v_return.id
          AND disposition_processed_at IS NULL
    )
    AND EXISTS (
        SELECT 1
        FROM public.refund_transactions
        WHERE return_id = v_return.id
          AND status = 'Successful'
    ) THEN
        UPDATE public.returns
        SET status = 'Completed'
        WHERE id = v_return.id;
    END IF;

    RETURN v_disposition_id;
END;
$$;


--
-- TOC entry 615 (class 1255 OID 18930)
-- Name: process_return_item_disposition(bigint, text, boolean, bigint, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.process_return_item_disposition(p_return_item_id bigint, p_condition text, p_restock boolean, p_location_id bigint, p_processed_by bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_item public.return_items%ROWTYPE;
    v_return public.returns%ROWTYPE;

    v_allocation record;
    v_layer public.inventory_cost_layers%ROWTYPE;

    v_remaining integer;
    v_available integer;
    v_restore integer;
    v_restored integer := 0;

    v_new_layer_id bigint;
BEGIN
    IF p_processed_by IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.staff
        WHERE id = p_processed_by
          AND is_active IS TRUE
          AND role IN ('Admin', 'Manager', 'Inventory Staff')
    ) THEN
        RAISE EXCEPTION 'An active authorized staff member is required.';
    END IF;

    IF p_condition IS NULL OR length(trim(p_condition)) = 0 THEN
        RAISE EXCEPTION 'Item condition is required.';
    END IF;

    SELECT *
    INTO v_item
    FROM public.return_items
    WHERE id = p_return_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Return item not found.';
    END IF;

    SELECT *
    INTO v_return
    FROM public.returns
    WHERE id = v_item.return_id
    FOR UPDATE;

    IF v_return.status <> 'Approved' THEN
        RAISE EXCEPTION 'Only approved returns can be processed.';
    END IF;

    IF v_item.disposition_processed_at IS NOT NULL THEN
        RAISE EXCEPTION 'This return item has already been processed.';
    END IF;

    IF p_restock AND p_location_id IS NULL THEN
        RAISE EXCEPTION
            'A destination location is required for restocking.';
    END IF;

    IF NOT p_restock AND p_location_id IS NOT NULL THEN
        RAISE EXCEPTION
            'A destination location is only allowed when restocking.';
    END IF;

    IF p_restock THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.inventory_locations
            WHERE id = p_location_id
              AND is_active = true
        ) THEN
            RAISE EXCEPTION
                'Destination inventory location is inactive or does not exist.';
        END IF;

        v_remaining := v_item.quantity;

        -- Restore the original FIFO allocations in order.
        FOR v_allocation IN
            SELECT
                sicl.id AS allocation_id,
                sicl.cost_layer_id,
                sicl.quantity AS allocated_quantity,
                sicl.unit_cost
            FROM public.sale_item_cost_layers sicl
            WHERE sicl.sale_item_id = v_item.sale_item_id
            ORDER BY sicl.cost_layer_id
            FOR UPDATE
        LOOP
            EXIT WHEN v_remaining <= 0;

            SELECT *
            INTO v_layer
            FROM public.inventory_cost_layers
            WHERE id = v_allocation.cost_layer_id
            FOR UPDATE;

            SELECT COALESCE(SUM(quantity), 0)
            INTO v_available
            FROM public.return_item_cost_layer_restorations
            WHERE sale_item_cost_layer_id = v_allocation.allocation_id;

            v_available :=
                v_allocation.allocated_quantity - v_available;

            IF v_available <= 0 THEN
                CONTINUE;
            END IF;

            v_restore := LEAST(v_remaining, v_available);

            -- A returned FIFO layer derives from the original layer.
            INSERT INTO public.inventory_cost_layers (
                receipt_item_id,
                source_cost_layer_id,
                variant_id,
                location_id,
                quantity_received,
                quantity_remaining,
                unit_cost,
                received_at
            )
            VALUES (
                NULL,
                v_layer.id,
                v_layer.variant_id,
                p_location_id,
                v_restore,
                v_restore,
                v_allocation.unit_cost,
                now()
            )
            RETURNING id INTO v_new_layer_id;

            INSERT INTO public.return_item_cost_layer_restorations (
                return_item_id,
                sale_item_cost_layer_id,
                location_id,
                quantity,
                restored_cost_layer_id
            )
            VALUES (
                p_return_item_id,
                v_allocation.allocation_id,
                p_location_id,
                v_restore,
                v_new_layer_id
            );

            v_remaining := v_remaining - v_restore;
            v_restored := v_restored + v_restore;
        END LOOP;

        IF v_remaining > 0 THEN
            RAISE EXCEPTION
                'Insufficient unreturned FIFO allocation quantity. Missing: %.',
                v_remaining;
        END IF;

        -- Restore physical inventory.
        INSERT INTO public.inventory_stock (
            variant_id,
            location_id,
            quantity_on_hand,
            quantity_reserved,
            updated_at
        )
        SELECT
            si.variant_id,
            p_location_id,
            v_item.quantity,
            0,
            now()
        FROM public.sale_items si
        WHERE si.id = v_item.sale_item_id
        ON CONFLICT (variant_id, location_id)
        DO UPDATE SET
            quantity_on_hand =
                public.inventory_stock.quantity_on_hand
                + EXCLUDED.quantity_on_hand,
            updated_at = now();

        INSERT INTO public.inventory_movements (
            variant_id,
            location_id,
            movement_type,
            quantity_change,
            reference_type,
            reference_id,
            notes,
            performed_by
        )
        SELECT
            si.variant_id,
            p_location_id,
            'Customer Return',
            v_item.quantity,
            'Return',
            v_return.id,
            'Restocked returned item ' || p_return_item_id::text,
            p_processed_by
        FROM public.sale_items si
        WHERE si.id = v_item.sale_item_id;
    END IF;

    UPDATE public.return_items
    SET
        condition = trim(p_condition),
        restock = p_restock,
        restock_location_id = p_location_id,
        disposition_processed_at = now(),
        disposition_processed_by = p_processed_by
    WHERE id = p_return_item_id;

    -- Complete the return once all item dispositions and a refund
    -- have been recorded.
    IF NOT EXISTS (
        SELECT 1
        FROM public.return_items
        WHERE return_id = v_return.id
          AND disposition_processed_at IS NULL
    )
    AND EXISTS (
        SELECT 1
        FROM public.refund_transactions
        WHERE return_id = v_return.id
          AND status = 'Successful'
    ) THEN
        UPDATE public.returns
        SET status = 'Completed'
        WHERE id = v_return.id;
    END IF;

    RETURN jsonb_build_object(
        'message', 'Return item disposition processed successfully.',
        'return_item_id', p_return_item_id,
        'restocked', p_restock,
        'quantity_restored', v_restored,
        'location_id', p_location_id
    );
END;
$$;


--
-- TOC entry 614 (class 1255 OID 18928)
-- Name: process_return_refund(bigint, bigint, numeric, text, bigint, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.process_return_refund(p_return_id bigint, p_payment_transaction_id bigint, p_amount numeric, p_refund_method text, p_processed_by bigint, p_reference_number text DEFAULT NULL::text, p_notes text DEFAULT NULL::text) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_return public.returns%ROWTYPE;
    v_payment public.payment_transactions%ROWTYPE;

    v_returnable_amount numeric(12,2);
    v_already_refunded numeric(12,2);
    v_payment_refunded numeric(12,2);
    v_payment_remaining numeric(12,2);
    v_total_paid numeric(12,2);
    v_total_refunded numeric(12,2);

    v_refund_id bigint;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'Refund amount must be greater than zero.';
    END IF;

    IF p_refund_method NOT IN (
        'Cash',
        'Card',
        'E-wallet',
        'Bank Transfer',
        'QR Payment',
        'Over-the-Counter',
        'Other'
    ) THEN
        RAISE EXCEPTION 'Invalid refund method.';
    END IF;

    SELECT *
    INTO v_return
    FROM public.returns
    WHERE id = p_return_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Return request not found.';
    END IF;

    IF v_return.status <> 'Approved' THEN
        RAISE EXCEPTION 'Only approved returns can be refunded.';
    END IF;

    SELECT *
    INTO v_payment
    FROM public.payment_transactions
    WHERE id = p_payment_transaction_id
    FOR UPDATE;

    IF NOT FOUND
       OR v_payment.sale_id <> v_return.sale_id
       OR v_payment.status <> 'Successful' THEN
        RAISE EXCEPTION
            'A successful payment belonging to this sale is required.';
    END IF;

    -- Calculate the returned items' recorded subtotal.
    -- Delivery fees are not included in this refund ceiling.
    SELECT COALESCE(
        SUM(
            (si.subtotal / NULLIF(si.quantity, 0))
            * ri.quantity
        ),
        0
    )
    INTO v_returnable_amount
    FROM public.return_items ri
    JOIN public.sale_items si
        ON si.id = ri.sale_item_id
    WHERE ri.return_id = p_return_id;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_already_refunded
    FROM public.refund_transactions
    WHERE return_id = p_return_id
      AND status = 'Successful';

    IF p_amount > v_returnable_amount - v_already_refunded THEN
        RAISE EXCEPTION
            'Refund exceeds the remaining returned-item subtotal. Maximum available: %.',
            GREATEST(v_returnable_amount - v_already_refunded, 0);
    END IF;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_payment_refunded
    FROM public.refund_transactions
    WHERE payment_transaction_id = p_payment_transaction_id
      AND status = 'Successful';

    v_payment_remaining := v_payment.amount - v_payment_refunded;

    IF p_amount > v_payment_remaining THEN
        RAISE EXCEPTION
            'Refund exceeds the remaining amount of this payment. Maximum available: %.',
            GREATEST(v_payment_remaining, 0);
    END IF;

    INSERT INTO public.refund_transactions (
        return_id,
        payment_transaction_id,
        amount,
        refund_method,
        reference_number,
        status,
        processed_by,
        processed_at,
        notes
    )
    VALUES (
        p_return_id,
        p_payment_transaction_id,
        p_amount,
        p_refund_method,
        p_reference_number,
        'Successful',
        p_processed_by,
        now(),
        p_notes
    )
    RETURNING id INTO v_refund_id;

    UPDATE public.returns
    SET refund_amount = v_already_refunded + p_amount
    WHERE id = p_return_id;

    -- Update the sale's payment status only when all successful
    -- payments for the sale have been fully refunded.
    SELECT COALESCE(SUM(amount), 0)
    INTO v_total_paid
    FROM public.payment_transactions
    WHERE sale_id = v_return.sale_id
      AND status = 'Successful';

    SELECT COALESCE(SUM(amount), 0)
    INTO v_total_refunded
    FROM public.refund_transactions rt
    JOIN public.returns r ON r.id = rt.return_id
    WHERE r.sale_id = v_return.sale_id
      AND rt.status = 'Successful';

    IF v_total_paid > 0 AND v_total_refunded >= v_total_paid THEN
        UPDATE public.sales
        SET payment_status = 'Refunded'
        WHERE id = v_return.sale_id;
    END IF;

    -- Complete only after all item dispositions are processed.
    IF NOT EXISTS (
        SELECT 1
        FROM public.return_items
        WHERE return_id = p_return_id
          AND disposition_processed_at IS NULL
    ) THEN
        UPDATE public.returns
        SET status = 'Completed'
        WHERE id = p_return_id;
    END IF;

    RETURN v_refund_id;
END;
$$;


--
-- TOC entry 601 (class 1255 OID 18402)
-- Name: receive_purchase(bigint, bigint, bigint, text, jsonb, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.receive_purchase(p_purchase_id bigint, p_location_id bigint, p_staff_id bigint, p_receipt_number text, p_items jsonb, p_notes text DEFAULT NULL::text) RETURNS bigint
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_purchase public.purchases%ROWTYPE;
    v_purchase_item public.purchase_items%ROWTYPE;

    v_receipt_id bigint;
    v_receipt_item_id bigint;

    v_item jsonb;
    v_purchase_item_id bigint;
    v_quantity integer;
    v_unit_cost numeric(12,2);

    v_total_items integer;
    v_unique_items integer;

    v_ordered_total bigint;
    v_received_total bigint;
BEGIN
    -- Validate required inputs
    IF p_purchase_id IS NULL
       OR p_location_id IS NULL
       OR p_staff_id IS NULL THEN
        RAISE EXCEPTION
            'Purchase, location, and receiving staff are required.';
    END IF;

    IF p_receipt_number IS NULL
       OR btrim(p_receipt_number) = '' THEN
        RAISE EXCEPTION 'Receipt number is required.';
    END IF;

    IF p_items IS NULL
       OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION
            'At least one receipt item is required.';
    END IF;

    -- Validate every item is a JSON object
    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS item(value)
        WHERE jsonb_typeof(item.value) IS DISTINCT FROM 'object'
    ) THEN
        RAISE EXCEPTION
            'Every receipt item must be a JSON object.';
    END IF;

    -- Reject duplicate purchase item IDs
    SELECT
        COUNT(*),
        COUNT(DISTINCT item.value ->> 'purchase_item_id')
    INTO
        v_total_items,
        v_unique_items
    FROM jsonb_array_elements(p_items) AS item(value);

    IF v_total_items <> v_unique_items THEN
        RAISE EXCEPTION
            'Duplicate purchase item IDs are not allowed.';
    END IF;

    -- Lock purchase against concurrent receiving
    SELECT *
    INTO v_purchase
    FROM public.purchases
    WHERE id = p_purchase_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Purchase not found.';
    END IF;

    IF v_purchase.status NOT IN (
        'Ordered',
        'Partially Received'
    ) THEN
        RAISE EXCEPTION
            'Only ordered or partially received purchases can be received.';
    END IF;

    -- Validate active location
    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_locations
        WHERE id = p_location_id
          AND is_active = true
    ) THEN
        RAISE EXCEPTION
            'Inventory location does not exist or is inactive.';
    END IF;

    -- Validate receiving staff
    IF NOT EXISTS (
        SELECT 1
        FROM public.staff
        WHERE id = p_staff_id
          AND is_active = true
          AND role IN (
              'Admin',
              'Manager',
              'Inventory Staff'
          )
    ) THEN
        RAISE EXCEPTION
            'Receiving staff must be active and authorized.';
    END IF;

    -- Create receipt header
    INSERT INTO public.purchase_receipts (
        purchase_id,
        location_id,
        receipt_number,
        received_by,
        notes
    )
    VALUES (
        p_purchase_id,
        p_location_id,
        p_receipt_number,
        p_staff_id,
        p_notes
    )
    RETURNING id INTO v_receipt_id;

    -- Process each received item
    FOR v_item IN
        SELECT value
        FROM jsonb_array_elements(p_items)
    LOOP
        -- Validate required JSON fields
        IF jsonb_typeof(v_item -> 'purchase_item_id')
                IS DISTINCT FROM 'number'
            OR jsonb_typeof(v_item -> 'quantity_received')
                IS DISTINCT FROM 'number'
            OR jsonb_typeof(v_item -> 'unit_cost')
                IS DISTINCT FROM 'number' THEN
            RAISE EXCEPTION
                'Receipt items require numeric purchase_item_id, quantity_received, and unit_cost.';
        END IF;

        -- IDs and quantities must be positive whole numbers
        IF (v_item ->> 'purchase_item_id')::numeric <= 0
            OR (v_item ->> 'purchase_item_id')::numeric
                <> trunc((v_item ->> 'purchase_item_id')::numeric)
            OR (v_item ->> 'quantity_received')::numeric <= 0
            OR (v_item ->> 'quantity_received')::numeric
                <> trunc((v_item ->> 'quantity_received')::numeric)
            OR (v_item ->> 'unit_cost')::numeric < 0 THEN
             RAISE EXCEPTION
                'Purchase item ID and received quantity must be positive whole numbers. Unit cost cannot be negative.';
        END IF;

        v_purchase_item_id :=
            (v_item ->> 'purchase_item_id')::bigint;

        v_quantity :=
            (v_item ->> 'quantity_received')::integer;

        v_unit_cost :=
            (v_item ->> 'unit_cost')::numeric;


        IF v_quantity <= 0 THEN
            RAISE EXCEPTION
                'Received quantity must be greater than zero.';
        END IF;

        IF v_unit_cost < 0 THEN
            RAISE EXCEPTION
                'Unit cost cannot be negative.';
        END IF;

        -- Lock and validate purchase item
        SELECT *
        INTO v_purchase_item
        FROM public.purchase_items
        WHERE id = v_purchase_item_id
          AND purchase_id = p_purchase_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Purchase item % does not belong to this purchase.',
                v_purchase_item_id;
        END IF;

        -- Prevent over-receiving
        IF v_purchase_item.received_quantity + v_quantity
            > v_purchase_item.quantity THEN
            RAISE EXCEPTION
                'Received quantity exceeds ordered quantity for purchase item %.',
                v_purchase_item_id;
        END IF;

        -- Update cumulative received quantity
        UPDATE public.purchase_items
        SET received_quantity =
            received_quantity + v_quantity
        WHERE id = v_purchase_item_id;

        -- Record receipt item
        INSERT INTO public.purchase_receipt_items (
            receipt_id,
            purchase_item_id,
            variant_id,
            quantity_received,
            unit_cost
        )
        VALUES (
            v_receipt_id,
            v_purchase_item_id,
            v_purchase_item.variant_id,
            v_quantity,
            v_unit_cost
        )
        RETURNING id INTO v_receipt_item_id;

        -- Update location stock
        INSERT INTO public.inventory_stock (
            variant_id,
            location_id,
            quantity_on_hand,
            quantity_reserved,
            updated_at
        )
        VALUES (
            v_purchase_item.variant_id,
            p_location_id,
            v_quantity,
            0,
            now()
        )
        ON CONFLICT (variant_id, location_id)
        DO UPDATE SET
            quantity_on_hand =
                public.inventory_stock.quantity_on_hand
                + EXCLUDED.quantity_on_hand,
            updated_at = now();

        -- Record inventory movement
        INSERT INTO public.inventory_movements (
            variant_id,
            location_id,
            movement_type,
            quantity_change,
            reference_type,
            reference_id,
            notes,
            performed_by
        )
        VALUES (
            v_purchase_item.variant_id,
            p_location_id,
            'Purchase',
            v_quantity,
            'Purchase Receipt',
            v_receipt_id,
            'Purchase receipt ' || p_receipt_number,
            p_staff_id
        );

        -- Create FIFO cost layer
        INSERT INTO public.inventory_cost_layers (
            receipt_item_id,
            variant_id,
            location_id,
            quantity_received,
            quantity_remaining,
            unit_cost,
            received_at
        )
        VALUES (
            v_receipt_item_id,
            v_purchase_item.variant_id,
            p_location_id,
            v_quantity,
            v_quantity,
            v_unit_cost,
            now()
        );
    END LOOP;

    -- Determine final purchase status
    SELECT
        COALESCE(SUM(quantity), 0),
        COALESCE(SUM(received_quantity), 0)
    INTO
        v_ordered_total,
        v_received_total
    FROM public.purchase_items
    WHERE purchase_id = p_purchase_id;

    IF v_ordered_total = 0 THEN
        RAISE EXCEPTION
            'Purchase has no items and cannot be received.';
    ELSIF v_received_total = v_ordered_total THEN
        UPDATE public.purchases
        SET status = 'Received',
            updated_by = p_staff_id,
            updated_at = now()
        WHERE id = p_purchase_id;
    ELSE
        UPDATE public.purchases
        SET status = 'Partially Received',
            updated_by = p_staff_id,
            updated_at = now()
        WHERE id = p_purchase_id;
    END IF;

    RETURN v_receipt_id;
END;
$$;


--
-- TOC entry 616 (class 1255 OID 19128)
-- Name: receive_return_item(bigint, bigint, text, text, bigint, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.receive_return_item(p_return_item_id bigint, p_location_id bigint, p_receipt_number text, p_return_channel text, p_received_by bigint, p_tracking_number text DEFAULT NULL::text, p_notes text DEFAULT NULL::text) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_item public.return_items%ROWTYPE;
    v_receipt_id bigint;
    v_receipt_item_id bigint;
BEGIN
    SELECT *
    INTO v_item
    FROM public.return_items
    WHERE id = p_return_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Return item not found.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.return_receipt_items
        WHERE return_item_id = p_return_item_id
    ) THEN
        RAISE EXCEPTION 'This return item has already been received.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_locations
        WHERE id = p_location_id
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Receiving location is inactive or does not exist.';
    END IF;

    IF p_return_channel NOT IN (
        'In-Store Drop-Off',
        'Courier Return',
        'Return-to-Sender'
    ) THEN
        RAISE EXCEPTION 'Invalid return channel.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.returns
        WHERE id = v_item.return_id
          AND status = 'Pending'
    ) THEN
        RAISE EXCEPTION
            'Only pending return requests can be physically received.';
    END IF;

    INSERT INTO public.return_receipts (
        return_id,
        receiving_location_id,
        receipt_number,
        return_channel,
        tracking_number,
        received_by,
        status,
        notes
    )
    VALUES (
        v_item.return_id,
        p_location_id,
        p_receipt_number,
        p_return_channel,
        p_tracking_number,
        p_received_by,
        'Pending Inspection',
        p_notes
    )
    ON CONFLICT (receipt_number) DO NOTHING
    RETURNING id INTO v_receipt_id;

    IF v_receipt_id IS NULL THEN
        SELECT id
        INTO v_receipt_id
        FROM public.return_receipts
        WHERE receipt_number = p_receipt_number
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Unable to create return receipt.';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.return_receipts
            WHERE id = v_receipt_id
              AND return_id <> v_item.return_id
        ) THEN
            RAISE EXCEPTION
                'Receipt number already belongs to another return.';
        END IF;
    END IF;

    INSERT INTO public.return_receipt_items (
        receipt_id,
        return_item_id,
        quantity_received
    )
    VALUES (
        v_receipt_id,
        p_return_item_id,
        v_item.quantity
    )
    RETURNING id INTO v_receipt_item_id;

    RETURN v_receipt_item_id;
END;
$$;


--
-- TOC entry 629 (class 1255 OID 19176)
-- Name: record_offline_payment_collection(bigint, bigint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_offline_payment_collection(p_payment_transaction_id bigint, p_recorded_by bigint, p_reference_number text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_payment public.payment_transactions%ROWTYPE;
    v_sale public.sales%ROWTYPE;
BEGIN
    -- Lock payment transaction.
    SELECT *
    INTO v_payment
    FROM public.payment_transactions
    WHERE id = p_payment_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment transaction not found.';
    END IF;

    -- Only offline payment methods are accepted.
    IF v_payment.payment_method NOT IN ('Cash', 'COD') THEN
        RAISE EXCEPTION 'Only Cash and COD payments can be collected by staff.';
    END IF;

    -- Payment must still be pending.
    IF v_payment.status <> 'Pending' THEN
        RAISE EXCEPTION 'Payment transaction is no longer pending.';
    END IF;

    -- Lock and retrieve associated sale.
    SELECT *
    INTO v_sale
    FROM public.sales
    WHERE id = v_payment.sale_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Associated order not found.';
    END IF;

    -- Validate the actual sales channel.
    IF v_sale.sales_channel IS DISTINCT FROM 'Online' THEN
        RAISE EXCEPTION 'Only online orders can use this collection workflow.';
    END IF;

    IF v_sale.status = 'Cancelled' THEN
        RAISE EXCEPTION 'Cancelled orders cannot receive payment.';
    END IF;

    IF v_sale.payment_status <> 'Unpaid' THEN
        RAISE EXCEPTION 'Order is not awaiting payment.';
    END IF;

    -- Confirm that the staff member exists and is active.
    IF NOT EXISTS (
        SELECT 1
        FROM public.staff
        WHERE id = p_recorded_by
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Active staff member not found.';
    END IF;

    -- Record actual payment collection.
    UPDATE public.payment_transactions
    SET status = 'Successful',
        paid_at = now(),
        recorded_by = p_recorded_by,
        reference_number = COALESCE(
            NULLIF(btrim(p_reference_number), ''),
            reference_number
        ),
        expires_at = NULL
    WHERE id = p_payment_transaction_id;

    UPDATE public.sales
    SET payment_status = 'Paid'
    WHERE id = v_sale.id;

    -- Keep active reservations; remove payment expiration.
    UPDATE public.inventory_reservations
    SET expires_at = NULL
    WHERE sale_id = v_sale.id
      AND status = 'Active';

    RETURN true;
END;
$$;


--
-- TOC entry 617 (class 1255 OID 19136)
-- Name: record_return_inspection(bigint, text, text, text, text, bigint, text[], boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_return_inspection(p_receipt_item_id bigint, p_grade text, p_responsibility text, p_return_eligibility text, p_findings text, p_inspected_by bigint, p_evidence_urls text[] DEFAULT '{}'::text[], p_violates_return_conditions boolean DEFAULT false) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_receipt_item public.return_receipt_items%ROWTYPE;
    v_receipt public.return_receipts%ROWTYPE;
    v_return public.returns%ROWTYPE;
    v_inspection_id bigint;
BEGIN
    SELECT *
    INTO v_receipt_item
    FROM public.return_receipt_items
    WHERE id = p_receipt_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Return receipt item not found.';
    END IF;

    SELECT *
    INTO v_receipt
    FROM public.return_receipts
    WHERE id = v_receipt_item.receipt_id
    FOR UPDATE;

    SELECT *
    INTO v_return
    FROM public.returns
    WHERE id = v_receipt.return_id
    FOR UPDATE;

    IF v_return.status <> 'Pending' THEN
        RAISE EXCEPTION 'Only pending returns can be inspected.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.return_inspections
        WHERE receipt_item_id = p_receipt_item_id
    ) THEN
        RAISE EXCEPTION 'This item has already been inspected.';
    END IF;

    IF p_grade NOT IN ('A', 'B', 'C') THEN
        RAISE EXCEPTION 'Invalid inspection grade.';
    END IF;

    IF p_responsibility NOT IN (
        'Manufacturing Defect',
        'Courier Damage',
        'Seller Damage',
        'Buyer Damage',
        'Change of Mind',
        'Undetermined'
    ) THEN
        RAISE EXCEPTION 'Invalid damage responsibility.';
    END IF;

    IF p_return_eligibility NOT IN (
        'Eligible',
        'Rejected',
        'Requires Manager Review'
    ) THEN
        RAISE EXCEPTION 'Invalid return eligibility decision.';
    END IF;

    IF p_findings IS NULL OR length(trim(p_findings)) = 0 THEN
        RAISE EXCEPTION 'Inspection findings are required.';
    END IF;

    IF p_responsibility = 'Buyer Damage'
       AND p_violates_return_conditions
       AND p_return_eligibility <> 'Rejected' THEN
        RAISE EXCEPTION
            'Buyer-caused damage violating return conditions must be rejected.';
    END IF;

    IF p_return_eligibility = 'Rejected'
       AND p_responsibility <> 'Buyer Damage'
       AND p_responsibility <> 'Change of Mind' THEN
        RAISE EXCEPTION
            'A rejection for this responsibility requires manager review.';
    END IF;

    INSERT INTO public.return_inspections (
        receipt_item_id,
        grade,
        responsibility,
        return_eligibility,
        findings,
        evidence_urls,
        inspected_by,
        violates_return_conditions
    )
    VALUES (
        p_receipt_item_id,
        p_grade,
        p_responsibility,
        p_return_eligibility,
        trim(p_findings),
        COALESCE(p_evidence_urls, '{}'),
        p_inspected_by,
        p_violates_return_conditions
    )
    RETURNING id INTO v_inspection_id;

    UPDATE public.return_receipts
    SET status = 'Inspected'
    WHERE id = v_receipt.id;

    IF p_return_eligibility = 'Rejected' THEN
        UPDATE public.returns
        SET
            status = 'Rejected',
            notes = concat_ws(
                E'\n',
                notes,
                'Rejected after inspection: ' || trim(p_findings)
            )
        WHERE id = v_return.id;
    END IF;

    RETURN v_inspection_id;
END;
$$;


--
-- TOC entry 621 (class 1255 OID 19168)
-- Name: record_supplier_return_claim_decision(bigint, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_supplier_return_claim_decision(p_claim_id bigint, p_approved boolean, p_resolution_notes text DEFAULT NULL::text) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    UPDATE public.supplier_return_claims
    SET
        status = CASE
            WHEN p_approved THEN 'Approved'
            ELSE 'Rejected'
        END,
        resolution_notes = p_resolution_notes,
        updated_at = now()
    WHERE id = p_claim_id
      AND status = 'Submitted';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Supplier claim not found or not in Submitted status.';
    END IF;

    RETURN p_claim_id;
END;
$$;


--
-- TOC entry 613 (class 1255 OID 18886)
-- Name: reject_return(bigint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reject_return(p_return_id bigint, p_reason text DEFAULT NULL::text) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_status text;
BEGIN
    SELECT status
    INTO v_status
    FROM public.returns
    WHERE id = p_return_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Return request not found.';
    END IF;

    IF v_status <> 'Pending' THEN
        RAISE EXCEPTION 'Only pending returns can be rejected.';
    END IF;

    UPDATE public.returns
    SET
        status = 'Rejected',
        notes = CASE
            WHEN p_reason IS NOT NULL
            THEN concat_ws(E'\n', notes, 'Rejection reason: ' || p_reason)
            ELSE notes
        END
    WHERE id = p_return_id;

    RETURN p_return_id;
END;
$$;


--
-- TOC entry 624 (class 1255 OID 19171)
-- Name: release_online_order_payment(bigint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_online_order_payment(p_payment_transaction_id bigint, p_terminal_status text) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_payment public.payment_transactions%ROWTYPE;
    v_sale public.sales%ROWTYPE;
    v_fulfillment public.order_fulfillments%ROWTYPE;
BEGIN
    IF p_terminal_status NOT IN ('Failed', 'Expired') THEN
        RAISE EXCEPTION 'Invalid terminal payment status.';
    END IF;

    SELECT *
    INTO v_payment
    FROM public.payment_transactions
    WHERE id = p_payment_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment transaction not found.';
    END IF;

    IF v_payment.status = p_terminal_status THEN
        RETURN true;
    END IF;

    IF v_payment.status <> 'Pending' THEN
        RAISE EXCEPTION 'Payment is already finalized.';
    END IF;

    SELECT *
    INTO v_sale
    FROM public.sales
    WHERE id = v_payment.sale_id
    FOR UPDATE;

    IF NOT FOUND OR v_sale.sales_channel <> 'Online' THEN
        RAISE EXCEPTION 'Online order not found.';
    END IF;

    IF v_sale.payment_status = 'Paid'
       OR v_sale.status = 'Cancelled' THEN
        RAISE EXCEPTION 'Order cannot be released.';
    END IF;

    UPDATE public.payment_transactions
    SET status = p_terminal_status,
        expires_at = NULL
    WHERE id = p_payment_transaction_id;

    -- Lock active reservations before releasing stock.
    PERFORM id
    FROM public.inventory_reservations
    WHERE sale_id = v_sale.id
      AND status = 'Active'
    ORDER BY location_id, variant_id
    FOR UPDATE;

    -- Restore the reserved quantity.
    UPDATE public.inventory_stock AS stock
    SET quantity_reserved = stock.quantity_reserved - released.quantity,
        updated_at = now()
    FROM (
        SELECT location_id, variant_id, SUM(quantity)::integer AS quantity
        FROM public.inventory_reservations
        WHERE sale_id = v_sale.id
          AND status = 'Active'
        GROUP BY location_id, variant_id
    ) AS released
    WHERE stock.location_id = released.location_id
      AND stock.variant_id = released.variant_id
      AND stock.quantity_reserved >= released.quantity;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_reservations AS reservation
        LEFT JOIN public.inventory_stock AS stock
          ON stock.location_id = reservation.location_id
         AND stock.variant_id = reservation.variant_id
        WHERE reservation.sale_id = v_sale.id
          AND reservation.status = 'Active'
          AND (
              stock.variant_id IS NULL
              OR stock.quantity_reserved < 0
          )
    ) THEN
        RAISE EXCEPTION 'Unable to release reserved inventory.';
    END IF;

    UPDATE public.inventory_reservations
    SET status = CASE
            WHEN p_terminal_status = 'Expired'
                THEN 'Expired'
            ELSE 'Released'
        END,
        released_at = now()
    WHERE sale_id = v_sale.id
      AND status = 'Active';

    -- Release any reserved discount.
    PERFORM public.finalize_discount_redemption(
        v_sale.id,
        'Released'
    );

    UPDATE public.sales
    SET status = 'Cancelled'
    WHERE id = v_sale.id;

    SELECT *
    INTO v_fulfillment
    FROM public.order_fulfillments
    WHERE sale_id = v_sale.id
    FOR UPDATE;

    IF FOUND AND v_fulfillment.status <> 'Cancelled' THEN

        UPDATE public.order_fulfillments
        SET status = 'Cancelled'
        WHERE id = v_fulfillment.id;

        INSERT INTO public.order_fulfillment_history (
            fulfillment_id,
            previous_location_id,
            new_location_id,
            previous_status,
            new_status,
            event_type,
            notes
        ) VALUES (
            v_fulfillment.id,
            v_fulfillment.location_id,
            v_fulfillment.location_id,
            v_fulfillment.status,
            'Cancelled',
            'Cancelled',
            'Order cancelled because payment was ' ||
                lower(p_terminal_status) || '.'
        );
    END IF;

    RETURN true;
END;
$$;


--
-- TOC entry 630 (class 1255 OID 19214)
-- Name: request_order_cancellation(bigint, text, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_order_cancellation(p_sale_id bigint, p_reason text, p_customer_id bigint DEFAULT NULL::bigint) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_sale public.sales%ROWTYPE;
    v_fulfillment public.order_fulfillments%ROWTYPE;
    v_cancellation_id bigint;
BEGIN
    IF p_reason IS NULL OR length(trim(p_reason)) = 0 THEN
        RAISE EXCEPTION 'Cancellation reason is required.';
    END IF;

    SELECT *
    INTO v_sale
    FROM public.sales
    WHERE id = p_sale_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found.';
    END IF;

    IF v_sale.sales_channel <> 'Online' THEN
        RAISE EXCEPTION 'Only online orders can use this workflow.';
    END IF;

    IF p_customer_id IS NOT NULL
       AND v_sale.customer_id IS DISTINCT FROM p_customer_id THEN
        RAISE EXCEPTION 'You cannot cancel another customer''s order.';
    END IF;

    IF v_sale.status NOT IN (
        'Pending',
        'Confirmed',
        'Processing'
    ) THEN
        RAISE EXCEPTION 'Order is not eligible for cancellation.';
    END IF;

    SELECT *
    INTO v_fulfillment
    FROM public.order_fulfillments
    WHERE sale_id = p_sale_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order fulfillment record not found.';
    END IF;

    IF v_fulfillment.status NOT IN (
        'Pending Store Acceptance',
        'Ready to Pick & Pack'
    ) THEN
        RAISE EXCEPTION
            'Cancellation is not allowed after pickup preparation or shipment.';
    END IF;

    INSERT INTO public.order_cancellations (
        sale_id,
        requested_by_customer_id,
        reason
    )
    VALUES (
        p_sale_id,
        p_customer_id,
        trim(p_reason)
    )
    RETURNING id INTO v_cancellation_id;

    RETURN v_cancellation_id;
END;
$$;


--
-- TOC entry 604 (class 1255 OID 18687)
-- Name: reserve_discount_redemption(bigint, bigint, bigint, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reserve_discount_redemption(p_discount_code_id bigint, p_sale_id bigint, p_customer_id bigint, p_expires_at timestamp with time zone) RETURNS bigint
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_discount public.discount_codes%ROWTYPE;
    v_sale_customer_id bigint;
    v_sale_discount numeric(12,2);
    v_total_usage bigint;
    v_customer_usage bigint;
    v_redemption_id bigint;
    v_existing_status text;
    v_existing_code_id bigint;
BEGIN
    IF p_discount_code_id IS NULL OR p_sale_id IS NULL OR p_customer_id IS NULL THEN
        RAISE EXCEPTION 'Discount reservation parameters are required.';
    END IF;

    IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
        RAISE EXCEPTION 'Discount reservation expiry must be in the future.';
    END IF;

    -- Serialize usage-limit checks for this discount code.
    SELECT * INTO v_discount
    FROM public.discount_codes
    WHERE id = p_discount_code_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Discount code not found.';
    END IF;

    IF NOT v_discount.is_active
       OR v_discount.starts_at > now()
       OR (v_discount.expires_at IS NOT NULL AND v_discount.expires_at <= now()) THEN
        RAISE EXCEPTION 'Discount code is not currently available.';
    END IF;

    SELECT customer_id, discount
    INTO v_sale_customer_id, v_sale_discount
    FROM public.sales
    WHERE id = p_sale_id
    FOR UPDATE;

    IF NOT FOUND OR v_sale_customer_id IS DISTINCT FROM p_customer_id THEN
        RAISE EXCEPTION 'Sale does not belong to this customer.';
    END IF;

    IF v_sale_discount IS NULL OR v_sale_discount <= 0 THEN
        RAISE EXCEPTION 'Sale has no applied discount.';
    END IF;

    SELECT id, status, discount_code_id
    INTO v_redemption_id, v_existing_status, v_existing_code_id
    FROM public.discount_redemptions
    WHERE sale_id = p_sale_id
    FOR UPDATE;

    IF FOUND THEN
        IF v_existing_code_id IS DISTINCT FROM p_discount_code_id THEN
            RAISE EXCEPTION 'Sale already uses another discount code.';
        END IF;
        IF v_existing_status = 'Reserved'
           AND EXISTS (
               SELECT 1 FROM public.discount_redemptions
               WHERE id = v_redemption_id
                 AND (expires_at IS NULL OR expires_at > now())
           ) THEN
            RETURN v_redemption_id;
        ELSIF v_existing_status = 'Redeemed' THEN
            RETURN v_redemption_id;
        ELSE
            RAISE EXCEPTION 'This sale already has an expired or released redemption.';
        END IF;
    END IF;

    SELECT COUNT(*) INTO v_total_usage
    FROM public.discount_redemptions
    WHERE discount_code_id = p_discount_code_id
      AND (
          status = 'Redeemed'
          OR (status = 'Reserved' AND (expires_at IS NULL OR expires_at > now()))
      );

    IF v_discount.total_usage_limit IS NOT NULL
       AND v_total_usage >= v_discount.total_usage_limit THEN
        RAISE EXCEPTION 'Discount code usage limit reached.';
    END IF;

    SELECT COUNT(*) INTO v_customer_usage
    FROM public.discount_redemptions
    WHERE discount_code_id = p_discount_code_id
      AND customer_id = p_customer_id
      AND (
          status = 'Redeemed'
          OR (status = 'Reserved' AND (expires_at IS NULL OR expires_at > now()))
      );

    IF v_discount.per_customer_usage_limit IS NOT NULL
       AND v_customer_usage >= v_discount.per_customer_usage_limit THEN
        RAISE EXCEPTION 'Customer discount usage limit reached.';
    END IF;

    INSERT INTO public.discount_redemptions (
        discount_code_id, sale_id, customer_id, status, expires_at
    ) VALUES (
        p_discount_code_id, p_sale_id, p_customer_id, 'Reserved', p_expires_at
    ) RETURNING id INTO v_redemption_id;

    RETURN v_redemption_id;
END;
$$;


--
-- TOC entry 622 (class 1255 OID 19169)
-- Name: resolve_supplier_return_claim(bigint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.resolve_supplier_return_claim(p_claim_id bigint, p_resolution_notes text) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    IF p_resolution_notes IS NULL
       OR btrim(p_resolution_notes) = '' THEN
        RAISE EXCEPTION
            'Resolution notes are required.';
    END IF;

    UPDATE public.supplier_return_claims
    SET
        status = 'Resolved',
        resolution_notes = p_resolution_notes,
        updated_at = now()
    WHERE id = p_claim_id
      AND status = 'Approved';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Only approved supplier claims can be resolved.';
    END IF;

    RETURN p_claim_id;
END;
$$;


--
-- TOC entry 573 (class 1255 OID 17526)
-- Name: rls_auto_enable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


--
-- TOC entry 637 (class 1255 OID 19260)
-- Name: submit_purchase(bigint, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_purchase(p_purchase_id bigint, p_staff_id bigint) RETURNS bigint
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_purchase public.purchases%ROWTYPE;
BEGIN
    IF p_staff_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.staff
        WHERE id = p_staff_id
          AND is_active IS TRUE
          AND role IN ('Admin', 'Manager', 'Inventory Staff')
    ) THEN
        RAISE EXCEPTION 'An active authorized staff member is required.';
    END IF;

    SELECT *
    INTO v_purchase
    FROM public.purchases
    WHERE id = p_purchase_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Purchase not found.';
    END IF;

    IF v_purchase.status <> 'Draft' THEN
        RAISE EXCEPTION 'Only draft purchases can be submitted.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.purchase_items
        WHERE purchase_id = p_purchase_id
    ) THEN
        RAISE EXCEPTION 'Purchase has no items.';
    END IF;

    UPDATE public.purchases
    SET status = 'Ordered',
        submitted_by = p_staff_id,
        updated_by = p_staff_id,
        updated_at = now()
    WHERE id = p_purchase_id;

    RETURN p_purchase_id;
END;
$$;


--
-- TOC entry 620 (class 1255 OID 19167)
-- Name: submit_supplier_return_claim(bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_supplier_return_claim(p_claim_id bigint) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    UPDATE public.supplier_return_claims
    SET
        status = 'Submitted',
        updated_at = now()
    WHERE id = p_claim_id
      AND status = 'Pending';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Supplier claim not found or not in Pending status.';
    END IF;

    RETURN p_claim_id;
END;
$$;


--
-- TOC entry 609 (class 1255 OID 18808)
-- Name: sync_product_variant_stock(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_product_variant_stock() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_variant_id bigint;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_variant_id := OLD.variant_id;

    ELSIF TG_OP = 'UPDATE'
        AND OLD.variant_id IS DISTINCT FROM NEW.variant_id THEN

        -- Recalculate the previous variant
        UPDATE public.product_variants
        SET stock_quantity = COALESCE(
            (
                SELECT SUM(quantity_on_hand)
                FROM public.inventory_stock
                WHERE variant_id = OLD.variant_id
            ),
            0
        )
        WHERE id = OLD.variant_id;

        v_variant_id := NEW.variant_id;

    ELSE
        v_variant_id := NEW.variant_id;
    END IF;

    -- Recalculate the affected variant
    UPDATE public.product_variants
    SET stock_quantity = COALESCE(
        (
            SELECT SUM(quantity_on_hand)
            FROM public.inventory_stock
            WHERE variant_id = v_variant_id
        ),
        0
    )
    WHERE id = v_variant_id;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;
END;
$$;


--
-- TOC entry 634 (class 1255 OID 19256)
-- Name: transfer_inventory_stock(bigint, bigint, bigint, integer, bigint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.transfer_inventory_stock(p_variant_id bigint, p_source_location_id bigint, p_destination_location_id bigint, p_quantity integer, p_staff_id bigint, p_notes text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_source public.inventory_stock%ROWTYPE;
    v_destination public.inventory_stock%ROWTYPE;
    v_layer record;

    v_remaining integer;
    v_take integer;
    v_layer_total bigint;
    v_source_movement_id bigint;
BEGIN
    IF p_staff_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.staff
        WHERE id = p_staff_id
          AND is_active IS TRUE
          AND role IN ('Admin', 'Manager', 'Inventory Staff')
    ) THEN
        RAISE EXCEPTION 'An active authorized staff member is required.';
    END IF;

    -- Validate inputs
    IF p_variant_id IS NULL
       OR p_source_location_id IS NULL
       OR p_destination_location_id IS NULL THEN
        RAISE EXCEPTION 'Variant and both locations are required.';
    END IF;

    IF p_source_location_id = p_destination_location_id THEN
        RAISE EXCEPTION 'Source and destination must be different.';
    END IF;

    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'Transfer quantity must be positive.';
    END IF;

    -- Validate active locations
    IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_locations
        WHERE id = p_source_location_id
          AND is_active = true
    ) OR NOT EXISTS (
        SELECT 1
        FROM public.inventory_locations
        WHERE id = p_destination_location_id
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Both inventory locations must be active.';
    END IF;

    -- Lock inventory rows in consistent order
    PERFORM 1
    FROM public.inventory_stock
    WHERE variant_id = p_variant_id
      AND location_id IN (
          p_source_location_id,
          p_destination_location_id
      )
    ORDER BY location_id
    FOR UPDATE;

    -- Load source inventory
    SELECT *
    INTO v_source
    FROM public.inventory_stock
    WHERE variant_id = p_variant_id
      AND location_id = p_source_location_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Source inventory record not found.';
    END IF;

    -- Load destination inventory
    SELECT *
    INTO v_destination
    FROM public.inventory_stock
    WHERE variant_id = p_variant_id
      AND location_id = p_destination_location_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Destination inventory record not found.';
    END IF;

    -- Validate available stock
    IF v_source.quantity_on_hand - v_source.quantity_reserved
       < p_quantity THEN
        RAISE EXCEPTION 'Insufficient available stock for transfer.';
    END IF;

    -- Validate FIFO coverage
    SELECT COALESCE(SUM(quantity_remaining), 0)
    INTO v_layer_total
    FROM public.inventory_cost_layers
    WHERE variant_id = p_variant_id
      AND location_id = p_source_location_id;

    IF v_layer_total < p_quantity THEN
        RAISE EXCEPTION
            'Insufficient FIFO cost-layer quantity for variant %.',
            p_variant_id;
    END IF;

    -- Lock source FIFO layers in oldest-first order
    PERFORM id
    FROM public.inventory_cost_layers
    WHERE variant_id = p_variant_id
      AND location_id = p_source_location_id
      AND quantity_remaining > 0
    ORDER BY received_at, id
    FOR UPDATE;

    -- Move physical stock
    UPDATE public.inventory_stock
    SET
        quantity_on_hand = quantity_on_hand - p_quantity,
        updated_at = now()
    WHERE variant_id = p_variant_id
      AND location_id = p_source_location_id;

    UPDATE public.inventory_stock
    SET
        quantity_on_hand = quantity_on_hand + p_quantity,
        updated_at = now()
    WHERE variant_id = p_variant_id
      AND location_id = p_destination_location_id;

    -- Move FIFO quantities while preserving original costs
    v_remaining := p_quantity;

    FOR v_layer IN
        SELECT
            id,
            quantity_remaining,
            unit_cost,
            received_at
        FROM public.inventory_cost_layers
        WHERE variant_id = p_variant_id
          AND location_id = p_source_location_id
          AND quantity_remaining > 0
        ORDER BY received_at, id
        FOR UPDATE
    LOOP
        EXIT WHEN v_remaining <= 0;

        v_take := LEAST(
            v_remaining,
            v_layer.quantity_remaining
        );

        -- Reduce source FIFO layer
        UPDATE public.inventory_cost_layers
        SET quantity_remaining = quantity_remaining - v_take
        WHERE id = v_layer.id;

        -- Create destination FIFO layer
        INSERT INTO public.inventory_cost_layers (
            receipt_item_id,
            source_cost_layer_id,
            variant_id,
            location_id,
            quantity_received,
            quantity_remaining,
            unit_cost,
            received_at
        )
        VALUES (
            NULL,
            v_layer.id,
            p_variant_id,
            p_destination_location_id,
            v_take,
            v_take,
            v_layer.unit_cost,
            v_layer.received_at
        );

        v_remaining := v_remaining - v_take;
    END LOOP;

    IF v_remaining > 0 THEN
        RAISE EXCEPTION 'FIFO transfer could not be completed.';
    END IF;

    -- Record source movement
    INSERT INTO public.inventory_movements (
        variant_id,
        location_id,
        movement_type,
        quantity_change,
        reference_type,
        notes,
        performed_by
    )
    VALUES (
        p_variant_id,
        p_source_location_id,
        'Transfer',
        -p_quantity,
        'Transfer',
        p_notes,
        p_staff_id
    )
    RETURNING id INTO v_source_movement_id;

    -- Record destination movement
    INSERT INTO public.inventory_movements (
        variant_id,
        location_id,
        movement_type,
        quantity_change,
        reference_type,
        reference_id,
        notes,
        performed_by
    )
    VALUES (
        p_variant_id,
        p_destination_location_id,
        'Transfer',
        p_quantity,
        'Transfer',
        v_source_movement_id,
        p_notes,
        p_staff_id
    );

    RETURN jsonb_build_object(
        'message', 'Stock and FIFO layers transferred successfully.',
        'variant_id', p_variant_id,
        'source_location_id', p_source_location_id,
        'destination_location_id', p_destination_location_id,
        'quantity', p_quantity,
        'transfer_reference', v_source_movement_id
    );
END;
$$;


--
-- TOC entry 628 (class 1255 OID 19175)
-- Name: update_order_fulfillment(bigint, text, bigint, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_order_fulfillment(p_fulfillment_id bigint, p_action text, p_performed_by bigint, p_tracking_number text DEFAULT NULL::text, p_notes text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_fulfillment public.order_fulfillments%ROWTYPE;

    v_method text;
    v_sale_method text;
    v_previous_status text;
    v_new_status text;
    v_event_type text;
    v_sale_status text;

    v_consume_inventory boolean := false;

    v_item record;
    v_layer record;

    v_remaining integer;
    v_take integer;
    v_layer_total bigint;
    v_updated_count integer;
BEGIN
    IF p_performed_by IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.staff
        WHERE id = p_performed_by
          AND is_active IS TRUE
          AND role IN ('Admin', 'Manager', 'Inventory Staff')
    ) THEN
        RAISE EXCEPTION 'An active authorized staff member is required.';
    END IF;

    -- 1. Lock fulfillment and parent sale.
    SELECT *
    INTO v_fulfillment
    FROM public.order_fulfillments
    WHERE id = p_fulfillment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Fulfillment record not found.';
    END IF;

    SELECT fulfillment_method, status
    INTO v_sale_method, v_sale_status
    FROM public.sales
    WHERE id = v_fulfillment.sale_id
    FOR UPDATE;

    IF NOT FOUND OR v_sale_status = 'Cancelled' THEN
        RAISE EXCEPTION 'Order not found or already cancelled.';
    END IF;

    IF v_sale_method IS DISTINCT FROM v_fulfillment.fulfillment_method THEN
        RAISE EXCEPTION 'Fulfillment method does not match the sales record.';
    END IF;

    IF v_sale_method NOT IN ('Delivery', 'Click & Collect') THEN
        RAISE EXCEPTION 'Unsupported fulfillment method.';
    END IF;

    v_method := v_fulfillment.fulfillment_method;
    v_previous_status := v_fulfillment.status;

    -- 2. Determine the inventory-consumption point.
    IF p_action = 'prepare'
       AND v_method = 'Delivery' THEN

        v_consume_inventory := true;

    ELSIF p_action = 'complete'
       AND v_method = 'Click & Collect' THEN

        v_consume_inventory := true;

    END IF;

    -- 3. Validate and consume reserved inventory when appropriate.
    IF v_consume_inventory THEN

        -- Lock sale items.
        PERFORM id
        FROM public.sale_items
        WHERE sale_id = v_fulfillment.sale_id
        ORDER BY variant_id, id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Order has no sale items.';
        END IF;

        -- Lock all reservations for this order.
        PERFORM id
        FROM public.inventory_reservations
        WHERE sale_id = v_fulfillment.sale_id
        ORDER BY location_id, variant_id, sale_item_id, id
        FOR UPDATE;

        -- Every sale item must have active reservations totaling
        -- exactly its ordered quantity.
        IF EXISTS (
            SELECT 1
            FROM public.sale_items AS si
            LEFT JOIN (
                SELECT
                    sale_item_id,
                    SUM(quantity)::bigint AS reserved_quantity
                FROM public.inventory_reservations
                WHERE sale_id = v_fulfillment.sale_id
                  AND status = 'Active'
                GROUP BY sale_item_id
            ) AS reservations
                ON reservations.sale_item_id = si.id
            WHERE si.sale_id = v_fulfillment.sale_id
              AND COALESCE(reservations.reserved_quantity, 0)
                  <> si.quantity
        ) THEN
            RAISE EXCEPTION
                'Active reservations do not match the ordered quantities.';
        END IF;

        -- Every reservation must belong to this fulfillment location
        -- and remain active.
        IF EXISTS (
            SELECT 1
            FROM public.inventory_reservations
            WHERE sale_id = v_fulfillment.sale_id
              AND (
                  status <> 'Active'
                  OR location_id <> v_fulfillment.location_id
              )
        ) THEN
            RAISE EXCEPTION
                'Reservations are inactive or assigned to another location.';
        END IF;

        -- Lock stock records in a consistent order.
        PERFORM stock.variant_id
        FROM public.inventory_stock AS stock
        JOIN (
            SELECT variant_id, location_id
            FROM public.inventory_reservations
            WHERE sale_id = v_fulfillment.sale_id
              AND status = 'Active'
            GROUP BY variant_id, location_id
        ) AS reserved
            ON reserved.variant_id = stock.variant_id
           AND reserved.location_id = stock.location_id
        ORDER BY stock.location_id, stock.variant_id
        FOR UPDATE OF stock;

        -- Lock FIFO layers in oldest-first order.
        PERFORM layer.id
        FROM public.inventory_cost_layers AS layer
        JOIN (
            SELECT variant_id, location_id
            FROM public.inventory_reservations
            WHERE sale_id = v_fulfillment.sale_id
              AND status = 'Active'
            GROUP BY variant_id, location_id
        ) AS reserved
            ON reserved.variant_id = layer.variant_id
           AND reserved.location_id = layer.location_id
        WHERE layer.quantity_remaining > 0
        ORDER BY layer.location_id, layer.variant_id,
                 layer.received_at, layer.id
        FOR UPDATE OF layer;

        -- Validate stock and FIFO coverage before changing anything.
        FOR v_item IN
            SELECT
                reservation.variant_id,
                reservation.location_id,
                SUM(reservation.quantity)::integer AS quantity
            FROM public.inventory_reservations AS reservation
            WHERE reservation.sale_id = v_fulfillment.sale_id
              AND reservation.status = 'Active'
            GROUP BY reservation.variant_id, reservation.location_id
            ORDER BY reservation.variant_id
        LOOP

            IF NOT EXISTS (
                SELECT 1
                FROM public.inventory_stock AS stock
                WHERE stock.variant_id = v_item.variant_id
                  AND stock.location_id = v_item.location_id
                  AND stock.quantity_on_hand >= v_item.quantity
                  AND stock.quantity_reserved >= v_item.quantity
            ) THEN
                RAISE EXCEPTION
                    'Insufficient reserved stock for variant %.',
                    v_item.variant_id;
            END IF;

            SELECT COALESCE(SUM(quantity_remaining), 0)
            INTO v_layer_total
            FROM public.inventory_cost_layers
            WHERE variant_id = v_item.variant_id
              AND location_id = v_item.location_id
              AND quantity_remaining > 0;

            IF v_layer_total < v_item.quantity THEN
                RAISE EXCEPTION
                    'Insufficient FIFO cost-layer quantity for variant %.',
                    v_item.variant_id;
            END IF;

        END LOOP;

        -- Deduct physical stock and reserved stock.
        FOR v_item IN
            SELECT
                reservation.variant_id,
                reservation.location_id,
                SUM(reservation.quantity)::integer AS quantity
            FROM public.inventory_reservations AS reservation
            WHERE reservation.sale_id = v_fulfillment.sale_id
              AND reservation.status = 'Active'
            GROUP BY reservation.variant_id, reservation.location_id
            ORDER BY reservation.variant_id
        LOOP

            UPDATE public.inventory_stock
            SET quantity_on_hand = quantity_on_hand - v_item.quantity,
                quantity_reserved = quantity_reserved - v_item.quantity,
                updated_at = now()
            WHERE variant_id = v_item.variant_id
              AND location_id = v_item.location_id
              AND quantity_on_hand >= v_item.quantity
              AND quantity_reserved >= v_item.quantity;

            GET DIAGNOSTICS v_updated_count = ROW_COUNT;

            IF v_updated_count <> 1 THEN
                RAISE EXCEPTION
                    'Unable to deduct inventory for variant %.',
                    v_item.variant_id;
            END IF;

            -- Record inventory movement.
            INSERT INTO public.inventory_movements (
                variant_id,
                location_id,
                movement_type,
                quantity_change,
                reference_type,
                reference_id,
                notes,
                performed_by
            )
            VALUES (
                v_item.variant_id,
                v_item.location_id,
                'Sale',
                -v_item.quantity,
                'Sale',
                v_fulfillment.sale_id,
                'Online order fulfillment',
                p_performed_by
            );

        END LOOP;

        -- Allocate FIFO costs to each sale item.
        FOR v_item IN
            SELECT
                si.id AS sale_item_id,
                si.variant_id,
                si.quantity
            FROM public.sale_items AS si
            WHERE si.sale_id = v_fulfillment.sale_id
            ORDER BY si.variant_id, si.id
        LOOP

            -- Prevent accidental duplicate cost consumption.
            IF EXISTS (
                SELECT 1
                FROM public.sale_item_cost_layers
                WHERE sale_item_id = v_item.sale_item_id
            ) THEN
                RAISE EXCEPTION
                    'FIFO allocations already exist for sale item %.',
                    v_item.sale_item_id;
            END IF;

            v_remaining := v_item.quantity;

            FOR v_layer IN
                SELECT
                    id,
                    quantity_remaining,
                    unit_cost
                FROM public.inventory_cost_layers
                WHERE variant_id = v_item.variant_id
                  AND location_id = v_fulfillment.location_id
                  AND quantity_remaining > 0
                ORDER BY received_at, id
                FOR UPDATE
            LOOP

                EXIT WHEN v_remaining <= 0;

                v_take := LEAST(
                    v_remaining,
                    v_layer.quantity_remaining
                );

                INSERT INTO public.sale_item_cost_layers (
                    sale_item_id,
                    cost_layer_id,
                    quantity,
                    unit_cost
                )
                VALUES (
                    v_item.sale_item_id,
                    v_layer.id,
                    v_take,
                    v_layer.unit_cost
                );

                UPDATE public.inventory_cost_layers
                SET quantity_remaining = quantity_remaining - v_take
                WHERE id = v_layer.id
                  AND quantity_remaining >= v_take;

                GET DIAGNOSTICS v_updated_count = ROW_COUNT;

                IF v_updated_count <> 1 THEN
                    RAISE EXCEPTION
                        'Unable to consume FIFO cost layer %.',
                        v_layer.id;
                END IF;

                v_remaining := v_remaining - v_take;

            END LOOP;

            IF v_remaining > 0 THEN
                RAISE EXCEPTION
                    'FIFO allocation incomplete for sale item %.',
                    v_item.sale_item_id;
            END IF;

        END LOOP;

        -- All reservations have now been consumed.
        UPDATE public.inventory_reservations
        SET status = 'Fulfilled'
        WHERE sale_id = v_fulfillment.sale_id
          AND status = 'Active';

    END IF;

    -- 4. Preserve the existing fulfillment status workflow.
    IF p_action = 'accept' THEN

        IF v_previous_status <> 'Pending Store Acceptance' THEN
            RAISE EXCEPTION 'Only pending store orders can be accepted.';
        END IF;

        v_new_status := 'Ready to Pick & Pack';
        v_event_type := 'Store Accepted';

        UPDATE public.order_fulfillments
        SET status = v_new_status,
            accepted_at = now(),
            accepted_by = p_performed_by
        WHERE id = p_fulfillment_id;

    ELSIF p_action = 'prepare' THEN

        IF v_previous_status <> 'Ready to Pick & Pack' THEN
            RAISE EXCEPTION 'Order is not ready for preparation.';
        END IF;

        IF v_method = 'Click & Collect' THEN
            v_new_status := 'Ready for Pickup';
            v_event_type := 'Ready for Pickup';

        ELSIF v_method = 'Delivery' THEN
            v_new_status := 'Shipped';
            v_event_type := 'Shipped';

        ELSE
            RAISE EXCEPTION 'Unsupported fulfillment method.';
        END IF;

        UPDATE public.order_fulfillments
        SET status = v_new_status,
            ready_at = now(),
            prepared_by = p_performed_by,
            shipped_at = CASE
                WHEN v_method = 'Delivery' THEN now()
                ELSE shipped_at
            END,
            tracking_number = CASE
                WHEN v_method = 'Delivery'
                    THEN COALESCE(p_tracking_number, tracking_number)
                ELSE tracking_number
            END
        WHERE id = p_fulfillment_id;

    ELSIF p_action = 'complete' THEN

        IF v_previous_status NOT IN (
            'Ready for Pickup',
            'Shipped'
        ) THEN
            RAISE EXCEPTION 'Order is not ready to be completed.';
        END IF;

        v_new_status := 'Completed';
        v_event_type := 'Completed';

        UPDATE public.order_fulfillments
        SET status = v_new_status,
            completed_at = now(),
            completed_by = p_performed_by
        WHERE id = p_fulfillment_id;

        -- Fulfillment completion and payment remain independent.
        UPDATE public.sales
        SET status = 'Completed'
        WHERE id = v_fulfillment.sale_id;

    ELSE
        RAISE EXCEPTION 'Invalid fulfillment action.';
    END IF;

    -- 5. Preserve notes behavior.
    IF p_notes IS NOT NULL THEN
        UPDATE public.order_fulfillments
        SET notes = p_notes
        WHERE id = p_fulfillment_id;
    END IF;

    SELECT *
    INTO v_fulfillment
    FROM public.order_fulfillments
    WHERE id = p_fulfillment_id;

    -- 6. Preserve fulfillment history.
    INSERT INTO public.order_fulfillment_history (
        fulfillment_id,
        previous_location_id,
        new_location_id,
        previous_status,
        new_status,
        event_type,
        performed_by,
        notes
    )
    VALUES (
        p_fulfillment_id,
        v_fulfillment.location_id,
        v_fulfillment.location_id,
        v_previous_status,
        v_new_status,
        v_event_type,
        p_performed_by,
        p_notes
    );

    RETURN to_jsonb(v_fulfillment);
END;
$$;


--
-- TOC entry 597 (class 1255 OID 18255)
-- Name: update_product(bigint, jsonb, text[], bigint[], jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_product(p_product_id bigint, p_product_fields jsonb DEFAULT '{}'::jsonb, p_audiences text[] DEFAULT NULL::text[], p_activity_ids bigint[] DEFAULT NULL::bigint[], p_variants jsonb DEFAULT NULL::jsonb) RETURNS bigint
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $_$
declare
    v_product record;
    v_variant jsonb;
    v_variant_id bigint;
    v_sku text;
    v_price numeric;
    v_stock integer;
begin
    -- 1. Validate product ID and fields
    if p_product_id is null or p_product_id <= 0 then
        raise exception 'Invalid product ID.';
    end if;

    if p_product_fields is null
       or jsonb_typeof(p_product_fields) is distinct from 'object' then
        raise exception 'Product fields must be a JSON object.';
    end if;

    if p_variants is not null
       and jsonb_typeof(p_variants) is distinct from 'array' then
        raise exception 'Variants must be a JSON array.';
    end if;

    -- 2. Lock the active product
    select *
    into v_product
    from public.products
    where id = p_product_id
      and is_active = true
    for update;

    if not found then
        raise exception 'Product not found or inactive.';
    end if;

    -- 3. Validate allowed product fields
    if exists (
        select 1
        from jsonb_object_keys(p_product_fields) as field(key)
        where field.key not in (
            'department_id',
            'brand_id',
            'name',
            'slug',
            'description',
            'image_url'
        )
    ) then
        raise exception 'Unknown product field.';
    end if;

    -- Validate name
    if p_product_fields ? 'name' then
        if jsonb_typeof(p_product_fields -> 'name') is distinct from 'string'
            or nullif(trim(p_product_fields ->> 'name'), '') is null then
             raise exception 'Invalid product name.';
        end if;
    end if;

    -- Validate slug
    if p_product_fields ? 'slug' then
        if jsonb_typeof(p_product_fields -> 'slug') is distinct from 'string'
            or nullif(trim(p_product_fields ->> 'slug'), '') is null then
             raise exception 'Invalid product slug.';
        end if;
    end if;

    -- Validate description
    if p_product_fields ? 'description'
        and jsonb_typeof(p_product_fields -> 'description')
            not in ('string', 'null') then
        raise exception 'Invalid product description.';
    end if;

    -- Validate image URL
    if p_product_fields ? 'image_url'
        and jsonb_typeof(p_product_fields -> 'image_url')
            not in ('string', 'null') then
        raise exception 'Invalid product image URL.';
    end if;

    -- Validate department
    if p_product_fields ? 'department_id' then
        if jsonb_typeof(p_product_fields -> 'department_id')
                is distinct from 'number'
            or (p_product_fields ->> 'department_id') !~ '^[1-9][0-9]*$' then
             raise exception 'Invalid department ID.';
        end if;

        if not exists (
            select 1
            from public.departments
            where id = (p_product_fields ->> 'department_id')::bigint
        ) then
            raise exception 'Invalid department.';
        end if;
    end if;

    -- Validate brand
    if p_product_fields ? 'brand_id' then
        if p_product_fields -> 'brand_id' = 'null'::jsonb then
            null;
        elsif jsonb_typeof(p_product_fields -> 'brand_id')
                    is distinct from 'number'
            or (p_product_fields ->> 'brand_id') !~ '^[1-9][0-9]*$' then
             raise exception 'Invalid brand ID.';
        elsif not exists (
            select 1
            from public.brands
            where id = (p_product_fields ->> 'brand_id')::bigint
        ) then
            raise exception 'Invalid brand.';
        end if;
    end if;

    -- 4. Update product fields
    update public.products
    set
        department_id = coalesce(
            (p_product_fields ->> 'department_id')::bigint,
            department_id
        ),
        brand_id = case
            when p_product_fields ? 'brand_id'
                then (p_product_fields ->> 'brand_id')::bigint
            else brand_id
        end,
        name = coalesce(p_product_fields ->> 'name', name),
        slug = coalesce(p_product_fields ->> 'slug', slug),
        description = case
            when p_product_fields ? 'description'
                then p_product_fields ->> 'description'
            else description
        end,
        image_url = case
            when p_product_fields ? 'image_url'
                then p_product_fields ->> 'image_url'
            else image_url
        end,
        updated_at = now()
    where id = p_product_id;

    -- 5. Replace audiences only when supplied
    if p_audiences is not null then
        if cardinality(p_audiences) = 0
           or exists (
                select 1
                from unnest(p_audiences) as a(value)
                where value is null
                   or value not in ('Men', 'Women', 'Kids', 'Unisex')
           )
           or cardinality(p_audiences) <> (
                select count(distinct value)
                from unnest(p_audiences) as a(value)
           ) then
            raise exception 'Invalid or duplicate audiences.';
        end if;

        delete from public.product_audiences
        where product_id = p_product_id;

        insert into public.product_audiences (product_id, audience)
        select p_product_id, value
        from unnest(p_audiences) as a(value);
    end if;

    -- 6. Replace activity associations only when supplied
    if p_activity_ids is not null then
        if cardinality(p_activity_ids) = 0
           or exists (
                select 1
                from unnest(p_activity_ids) as a(value)
                where value is null
           )
           or cardinality(p_activity_ids) <> (
                select count(distinct value)
                from unnest(p_activity_ids) as a(value)
           ) then
            raise exception 'Invalid or duplicate activity IDs.';
        end if;

        if exists (
            select 1
            from unnest(p_activity_ids) as a(value)
            left join public.activities act on act.id = value
            where act.id is null
        ) then
            raise exception 'Invalid activity.';
        end if;

        delete from public.product_activities
        where product_id = p_product_id;

        insert into public.product_activities (product_id, activity_id)
        select p_product_id, value
        from unnest(p_activity_ids) as a(value);
    end if;

    -- 7. Validate and process variants
    if p_variants is not null then

        -- Reject duplicate existing variant IDs
        if exists (
            select 1
            from (
                select value ->> 'id' as variant_id
                from jsonb_array_elements(p_variants) as item(value)
                where jsonb_typeof(value) = 'object'
                  and value ? 'id'
            ) submitted_variants
            group by variant_id
            having count(*) > 1
    ) then
        raise exception 'Duplicate variant IDs.';
    end if;
    
        for v_variant in
            select value
            from jsonb_array_elements(p_variants)
        loop
            if jsonb_typeof(v_variant) is distinct from 'object' then
                raise exception 'Each variant must be an object.';
            end if;

            if exists (
                select 1
                from jsonb_object_keys(v_variant) as field(key)
                where field.key not in (
                    'id',
                    'sku',
                    'size',
                    'color',
                    'material',
                    'price',
                    'stock_quantity',
                    'is_active'
                )
            ) then
                raise exception 'Unknown variant field.';
            end if;

            v_variant_id := null;

            if v_variant ? 'id' then
                if jsonb_typeof(v_variant -> 'id') is distinct from 'number'
                   or (v_variant ->> 'id') !~ '^[1-9][0-9]*$' then
                    raise exception 'Invalid variant ID.';
                end if;

                v_variant_id := (v_variant ->> 'id')::bigint;

                if not exists (
                    select 1
                    from public.product_variants
                    where id = v_variant_id
                      and product_id = p_product_id
                ) then
                    raise exception 'Variant does not belong to this product.';
                end if;
            end if;

            
    -- Validate and resolve SKU
    if v_variant_id is not null then
        if v_variant ? 'sku' then
            if jsonb_typeof(v_variant -> 'sku') is distinct from 'string'
               or nullif(trim(v_variant ->> 'sku'), '') is null
               or length(v_variant ->> 'sku') > 100 then
               raise exception 'Invalid variant SKU.';
            end if;

             v_sku := trim(v_variant ->> 'sku');
        else
             select sku
            into v_sku
            from public.product_variants
            where id = v_variant_id
              and product_id = p_product_id;
        end if;
    else
        if jsonb_typeof(v_variant -> 'sku') is distinct from 'string'
           or nullif(trim(v_variant ->> 'sku'), '') is null
           or length(v_variant ->> 'sku') > 100 then
           raise exception 'New variants require a valid SKU.';
        end if;

         v_sku := trim(v_variant ->> 'sku');
    end if;

    -- Validate and resolve price
    if v_variant_id is not null then
        if v_variant ? 'price' then
            if jsonb_typeof(v_variant -> 'price') is distinct from 'number'
               or (v_variant ->> 'price') !~ '^[0-9]+(\.[0-9]{1,2})?$' then
               raise exception 'Invalid variant price.';
            end if;

            v_price := (v_variant ->> 'price')::numeric;
        else
            select price
            into v_price
            from public.product_variants
            where id = v_variant_id
              and product_id = p_product_id;
        end if;
    else
        if jsonb_typeof(v_variant -> 'price') is distinct from 'number'
           or (v_variant ->> 'price') !~ '^[0-9]+(\.[0-9]{1,2})?$' then
            raise exception 'New variants require a valid price.';
        end if;

        v_price := (v_variant ->> 'price')::numeric;
    end if;

    if v_price < 0 or v_price > 9999999999.99 then
        raise exception 'Invalid variant price.';
    end if;

    -- Resolve stock quantity
    if v_variant ? 'stock_quantity' then
        if jsonb_typeof(v_variant -> 'stock_quantity')
            is distinct from 'number'
           or (v_variant ->> 'stock_quantity') !~ '^[0-9]+$'
           or (v_variant ->> 'stock_quantity')::numeric > 2147483647 then
            raise exception 'Invalid stock quantity.';
        end if;

        v_stock := (v_variant ->> 'stock_quantity')::integer;
    elsif v_variant_id is not null then
        select stock_quantity
        into v_stock
        from public.product_variants
        where id = v_variant_id
          and product_id = p_product_id;
    else
        v_stock := 0;
    end if;

    -- Validate active status
    if v_variant ? 'is_active'
        and jsonb_typeof(v_variant -> 'is_active')
            is distinct from 'boolean' then
        raise exception 'Invalid variant status.';
    end if;

    -- Validate optional text fields
    if (v_variant ? 'size')
        and jsonb_typeof(v_variant -> 'size') not in ('string', 'null') then
         raise exception 'Invalid variant size.';
    end if;

    if (v_variant ? 'color')
        and jsonb_typeof(v_variant -> 'color') not in ('string', 'null') then
         raise exception 'Invalid variant color.';
    end if;

    if (v_variant ? 'material')
        and jsonb_typeof(v_variant -> 'material') not in ('string', 'null') then
         raise exception 'Invalid variant material.';
    end if;

    -- Check SKU uniqueness
    if exists (
        select 1
        from public.product_variants pv
        where pv.sku = v_sku
          and pv.id is distinct from v_variant_id
    ) then
        raise exception 'SKU already exists.';
    end if;

    -- Update existing variant or insert new variant
    if v_variant_id is not null then
        update public.product_variants
        set
            sku = v_sku,
            size = case
                when v_variant ? 'size' then v_variant ->> 'size'
                else size
            end,
            color = case
                when v_variant ? 'color' then v_variant ->> 'color'
                else color
            end,
            material = case
                when v_variant ? 'material' then v_variant ->> 'material'
                else material
            end,
            price = v_price,
            stock_quantity = v_stock,
            is_active = case
                when v_variant ? 'is_active'
                    then (v_variant ->> 'is_active')::boolean
                else is_active
            end
        where id = v_variant_id
          and product_id = p_product_id;
    else
        insert into public.product_variants (
            product_id,
            sku,
            size,
            color,
            material,
            price,
            stock_quantity,
            is_active
        )
        values (
            p_product_id,
            v_sku,
            v_variant ->> 'size',
            v_variant ->> 'color',
            v_variant ->> 'material',
            v_price,
            v_stock,
            coalesce((v_variant ->> 'is_active')::boolean, true)
        );
    end if;

        end loop;
    end if;

    return p_product_id;
end;
$_$;


--
-- TOC entry 636 (class 1255 OID 19259)
-- Name: update_purchase(bigint, bigint, date, text, jsonb, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_purchase(p_purchase_id bigint, p_supplier_id bigint, p_purchase_date date, p_notes text, p_items jsonb, p_staff_id bigint) RETURNS bigint
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_purchase public.purchases%ROWTYPE;
    v_item jsonb;
BEGIN
    IF p_staff_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.staff
        WHERE id = p_staff_id
          AND is_active IS TRUE
          AND role IN ('Admin', 'Manager', 'Inventory Staff')
    ) THEN
        RAISE EXCEPTION 'An active authorized staff member is required.';
    END IF;

    SELECT *
    INTO v_purchase
    FROM public.purchases
    WHERE id = p_purchase_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Purchase not found.';
    END IF;

    IF v_purchase.status <> 'Draft' THEN
        RAISE EXCEPTION 'Only draft purchases can be edited.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.purchase_receipts
        WHERE purchase_id = p_purchase_id
    ) THEN
        RAISE EXCEPTION 'A purchase with receipt history cannot be edited.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.suppliers
        WHERE id = p_supplier_id AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Supplier does not exist or is inactive.';
    END IF;

    IF p_items IS NULL
       OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'At least one purchase item is required.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS x(value)
        WHERE jsonb_typeof(x.value) IS DISTINCT FROM 'object'
           OR jsonb_typeof(x.value -> 'variant_id') IS DISTINCT FROM 'number'
           OR jsonb_typeof(x.value -> 'quantity') IS DISTINCT FROM 'number'
           OR jsonb_typeof(x.value -> 'unit_cost') IS DISTINCT FROM 'number'
           OR (x.value ->> 'variant_id')::numeric <= 0
           OR (x.value ->> 'variant_id')::numeric <> trunc((x.value ->> 'variant_id')::numeric)
           OR (x.value ->> 'quantity')::numeric <= 0
           OR (x.value ->> 'quantity')::numeric <> trunc((x.value ->> 'quantity')::numeric)
           OR (x.value ->> 'unit_cost')::numeric < 0
    ) THEN
        RAISE EXCEPTION 'Invalid purchase item values.';
    END IF;

    IF (
        SELECT count(*) <> count(DISTINCT (x.value ->> 'variant_id'))
        FROM jsonb_array_elements(p_items) AS x(value)
    ) THEN
        RAISE EXCEPTION 'Duplicate product variants are not allowed.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS x(value)
        LEFT JOIN public.product_variants v
          ON v.id = (x.value ->> 'variant_id')::bigint
        WHERE v.id IS NULL OR v.is_active IS NOT TRUE
    ) THEN
        RAISE EXCEPTION 'A product variant does not exist or is inactive.';
    END IF;

    UPDATE public.purchases
    SET
        supplier_id = p_supplier_id,
        purchase_date = COALESCE(p_purchase_date, purchase_date),
        notes = p_notes,
        updated_by = p_staff_id,
        updated_at = now()
    WHERE id = p_purchase_id;

    DELETE FROM public.purchase_items
    WHERE purchase_id = p_purchase_id;

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
    LOOP
        INSERT INTO public.purchase_items (
            purchase_id,
            variant_id,
            quantity,
            unit_cost
        )
        VALUES (
            p_purchase_id,
            (v_item ->> 'variant_id')::bigint,
            (v_item ->> 'quantity')::integer,
            (v_item ->> 'unit_cost')::numeric
        );
    END LOOP;

    RETURN p_purchase_id;
END;
$$;


--
-- TOC entry 610 (class 1255 OID 18881)
-- Name: validate_return_item(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_return_item() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
    v_return_sale_id bigint;
    v_sale_item_sale_id bigint;
    v_sold_quantity integer;
    v_already_returned integer;
BEGIN
    -- Validate quantity
    IF NEW.quantity IS NULL OR NEW.quantity <= 0 THEN
        RAISE EXCEPTION 'Return quantity must be positive.';
    END IF;

    -- Get the sale associated with this return
    SELECT sale_id
    INTO v_return_sale_id
    FROM public.returns
    WHERE id = NEW.return_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Return record not found.';
    END IF;

    -- Lock the original sale item
    SELECT sale_id, quantity
    INTO v_sale_item_sale_id, v_sold_quantity
    FROM public.sale_items
    WHERE id = NEW.sale_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Original sale item not found.';
    END IF;

    -- Ensure the item belongs to the correct sale
    IF v_return_sale_id <> v_sale_item_sale_id THEN
        RAISE EXCEPTION
            'Sale item does not belong to the specified sale.';
    END IF;

    -- Calculate quantities already requested or completed
    SELECT COALESCE(SUM(ri.quantity), 0)
    INTO v_already_returned
    FROM public.return_items ri
    JOIN public.returns r
        ON r.id = ri.return_id
    WHERE ri.sale_item_id = NEW.sale_item_id
      AND r.status <> 'Rejected'
      AND (
          TG_OP = 'INSERT'
          OR ri.id <> NEW.id
      );

    -- Prevent returning more than purchased
    IF v_already_returned + NEW.quantity > v_sold_quantity THEN
        RAISE EXCEPTION
            'Return quantity exceeds the remaining eligible quantity. Purchased: %, Already requested: %, New request: %.',
            v_sold_quantity,
            v_already_returned,
            NEW.quantity;
    END IF;

    RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- TOC entry 387 (class 1259 OID 17679)
-- Name: activities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activities (
    id bigint NOT NULL,
    name text NOT NULL,
    slug text NOT NULL
);


--
-- TOC entry 386 (class 1259 OID 17678)
-- Name: activities_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.activities ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.activities_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 388 (class 1259 OID 17690)
-- Name: activity_classification_map; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_classification_map (
    activity_id bigint NOT NULL,
    classification_id bigint NOT NULL
);


--
-- TOC entry 385 (class 1259 OID 17667)
-- Name: activity_classifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_classifications (
    id bigint NOT NULL,
    name text NOT NULL,
    slug text NOT NULL
);


--
-- TOC entry 384 (class 1259 OID 17666)
-- Name: activity_classifications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.activity_classifications ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.activity_classifications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 390 (class 1259 OID 17721)
-- Name: brands; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brands (
    id bigint NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- TOC entry 389 (class 1259 OID 17720)
-- Name: brands_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.brands ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.brands_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 442 (class 1259 OID 18672)
-- Name: business_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.business_settings (
    id bigint NOT NULL,
    currency_code text DEFAULT 'PHP'::text NOT NULL,
    delivery_fee numeric(12,2),
    tax_rate numeric(5,4),
    is_active boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_settings_currency_check CHECK ((currency_code = 'PHP'::text)),
    CONSTRAINT business_settings_delivery_fee_check CHECK (((delivery_fee IS NULL) OR (delivery_fee >= (0)::numeric))),
    CONSTRAINT business_settings_tax_rate_check CHECK (((tax_rate IS NULL) OR ((tax_rate >= (0)::numeric) AND (tax_rate <= (1)::numeric))))
);


--
-- TOC entry 441 (class 1259 OID 18671)
-- Name: business_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.business_settings ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.business_settings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 464 (class 1259 OID 19073)
-- Name: courier_damage_claims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.courier_damage_claims (
    id bigint NOT NULL,
    disposition_id bigint NOT NULL,
    courier_name text NOT NULL,
    tracking_number text,
    claim_reference text,
    claimed_amount numeric(12,2) NOT NULL,
    status text DEFAULT 'Pending'::text NOT NULL,
    evidence_urls text[] DEFAULT '{}'::text[] NOT NULL,
    resolution_notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT courier_damage_claims_claimed_amount_check CHECK ((claimed_amount >= (0)::numeric)),
    CONSTRAINT courier_damage_claims_status_check CHECK ((status = ANY (ARRAY['Pending'::text, 'Submitted'::text, 'Under Review'::text, 'Approved'::text, 'Rejected'::text, 'Paid'::text])))
);


--
-- TOC entry 463 (class 1259 OID 19072)
-- Name: courier_damage_claims_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.courier_damage_claims ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.courier_damage_claims_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 406 (class 1259 OID 17893)
-- Name: customers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customers (
    id bigint NOT NULL,
    full_name text NOT NULL,
    email text,
    phone text,
    address text,
    created_at timestamp with time zone DEFAULT now(),
    auth_user_id uuid
);


--
-- TOC entry 405 (class 1259 OID 17892)
-- Name: customers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.customers ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.customers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 383 (class 1259 OID 17654)
-- Name: departments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.departments (
    id bigint NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- TOC entry 382 (class 1259 OID 17653)
-- Name: departments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.departments ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.departments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 437 (class 1259 OID 18596)
-- Name: discount_code_brands; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discount_code_brands (
    discount_code_id bigint NOT NULL,
    brand_id bigint NOT NULL
);


--
-- TOC entry 438 (class 1259 OID 18611)
-- Name: discount_code_departments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discount_code_departments (
    discount_code_id bigint NOT NULL,
    department_id bigint NOT NULL
);


--
-- TOC entry 436 (class 1259 OID 18581)
-- Name: discount_code_products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discount_code_products (
    discount_code_id bigint NOT NULL,
    product_id bigint NOT NULL
);


--
-- TOC entry 435 (class 1259 OID 18559)
-- Name: discount_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discount_codes (
    id bigint NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    description text,
    discount_type text NOT NULL,
    discount_value numeric(12,2) NOT NULL,
    max_discount_amount numeric(12,2),
    min_purchase_amount numeric(12,2) DEFAULT 0 NOT NULL,
    scope text DEFAULT 'Order-wide'::text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone,
    total_usage_limit integer,
    per_customer_usage_limit integer,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT discount_codes_code_format CHECK (((code = upper(btrim(code))) AND (code <> ''::text))),
    CONSTRAINT discount_codes_customer_limit_check CHECK (((per_customer_usage_limit IS NULL) OR (per_customer_usage_limit > 0))),
    CONSTRAINT discount_codes_dates_check CHECK (((expires_at IS NULL) OR (expires_at > starts_at))),
    CONSTRAINT discount_codes_max_discount_check CHECK (((max_discount_amount IS NULL) OR ((discount_type = 'Percentage'::text) AND (max_discount_amount > (0)::numeric)))),
    CONSTRAINT discount_codes_minimum_check CHECK ((min_purchase_amount >= (0)::numeric)),
    CONSTRAINT discount_codes_scope_check CHECK ((scope = ANY (ARRAY['Order-wide'::text, 'Specific Items'::text]))),
    CONSTRAINT discount_codes_total_limit_check CHECK (((total_usage_limit IS NULL) OR (total_usage_limit > 0))),
    CONSTRAINT discount_codes_type_check CHECK ((discount_type = ANY (ARRAY['Percentage'::text, 'Fixed Amount'::text]))),
    CONSTRAINT discount_codes_value_check CHECK (((discount_value > (0)::numeric) AND ((discount_type <> 'Percentage'::text) OR (discount_value <= (100)::numeric))))
);


--
-- TOC entry 434 (class 1259 OID 18558)
-- Name: discount_codes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.discount_codes ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.discount_codes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 440 (class 1259 OID 18627)
-- Name: discount_redemptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discount_redemptions (
    id bigint NOT NULL,
    discount_code_id bigint NOT NULL,
    sale_id bigint NOT NULL,
    customer_id bigint NOT NULL,
    status text DEFAULT 'Reserved'::text NOT NULL,
    reserved_at timestamp with time zone DEFAULT now() NOT NULL,
    redeemed_at timestamp with time zone,
    released_at timestamp with time zone,
    expires_at timestamp with time zone,
    CONSTRAINT discount_redemptions_status_check CHECK ((status = ANY (ARRAY['Reserved'::text, 'Redeemed'::text, 'Released'::text]))),
    CONSTRAINT discount_redemptions_timestamps_check CHECK ((((status = 'Reserved'::text) AND (redeemed_at IS NULL) AND (released_at IS NULL)) OR ((status = 'Redeemed'::text) AND (redeemed_at IS NOT NULL) AND (released_at IS NULL)) OR ((status = 'Released'::text) AND (redeemed_at IS NULL) AND (released_at IS NOT NULL))))
);


--
-- TOC entry 439 (class 1259 OID 18626)
-- Name: discount_redemptions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.discount_redemptions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.discount_redemptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 425 (class 1259 OID 18370)
-- Name: inventory_cost_layers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_cost_layers (
    id bigint NOT NULL,
    receipt_item_id bigint,
    variant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    quantity_received integer NOT NULL,
    quantity_remaining integer NOT NULL,
    unit_cost numeric(12,2) NOT NULL,
    received_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    source_cost_layer_id bigint,
    CONSTRAINT inventory_cost_layers_check CHECK (((quantity_remaining >= 0) AND (quantity_remaining <= quantity_received))),
    CONSTRAINT inventory_cost_layers_origin_check CHECK ((((receipt_item_id IS NOT NULL) AND (source_cost_layer_id IS NULL)) OR ((receipt_item_id IS NULL) AND (source_cost_layer_id IS NOT NULL)))),
    CONSTRAINT inventory_cost_layers_quantity_received_check CHECK ((quantity_received > 0)),
    CONSTRAINT inventory_cost_layers_unit_cost_check CHECK ((unit_cost >= (0)::numeric))
);


--
-- TOC entry 424 (class 1259 OID 18369)
-- Name: inventory_cost_layers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.inventory_cost_layers ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.inventory_cost_layers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 418 (class 1259 OID 18260)
-- Name: inventory_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_locations (
    id bigint NOT NULL,
    name text NOT NULL,
    code text NOT NULL,
    location_type text NOT NULL,
    address text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_locations_location_type_check CHECK ((location_type = ANY (ARRAY['Warehouse'::text, 'Store'::text])))
);


--
-- TOC entry 417 (class 1259 OID 18259)
-- Name: inventory_locations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.inventory_locations ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.inventory_locations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 404 (class 1259 OID 17873)
-- Name: inventory_movements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_movements (
    id bigint NOT NULL,
    variant_id bigint NOT NULL,
    movement_type text NOT NULL,
    quantity_change integer NOT NULL,
    reference_type text,
    reference_id bigint,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    location_id bigint,
    performed_by bigint,
    CONSTRAINT inventory_movements_movement_type_check CHECK ((movement_type = ANY (ARRAY['Purchase'::text, 'Sale'::text, 'Customer Return'::text, 'Supplier Return'::text, 'Adjustment'::text, 'Damage'::text, 'Transfer'::text]))),
    CONSTRAINT inventory_movements_quantity_change_check CHECK ((quantity_change <> 0))
);


--
-- TOC entry 403 (class 1259 OID 17872)
-- Name: inventory_movements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.inventory_movements ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.inventory_movements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 429 (class 1259 OID 18453)
-- Name: inventory_reservations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_reservations (
    id bigint NOT NULL,
    sale_id bigint NOT NULL,
    sale_item_id bigint NOT NULL,
    variant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    quantity integer NOT NULL,
    status text DEFAULT 'Active'::text NOT NULL,
    expires_at timestamp with time zone,
    released_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_reservations_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT inventory_reservations_status_check CHECK ((status = ANY (ARRAY['Active'::text, 'Released'::text, 'Fulfilled'::text, 'Expired'::text])))
);


--
-- TOC entry 428 (class 1259 OID 18452)
-- Name: inventory_reservations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.inventory_reservations ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.inventory_reservations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 419 (class 1259 OID 18274)
-- Name: inventory_stock; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_stock (
    variant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    quantity_on_hand integer DEFAULT 0 NOT NULL,
    quantity_reserved integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_stock_quantity_on_hand_check CHECK ((quantity_on_hand >= 0)),
    CONSTRAINT inventory_stock_quantity_reserved_check CHECK ((quantity_reserved >= 0)),
    CONSTRAINT inventory_stock_reserved_limit CHECK ((quantity_reserved <= quantity_on_hand))
);


--
-- TOC entry 443 (class 1259 OID 18688)
-- Name: online_order_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.online_order_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- TOC entry 470 (class 1259 OID 19178)
-- Name: order_cancellations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_cancellations (
    id bigint NOT NULL,
    sale_id bigint NOT NULL,
    requested_by_customer_id bigint,
    reason text NOT NULL,
    status text DEFAULT 'Pending'::text NOT NULL,
    processed_by bigint,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    notes text,
    CONSTRAINT order_cancellations_reason_check CHECK ((length(TRIM(BOTH FROM reason)) > 0)),
    CONSTRAINT order_cancellations_status_check CHECK ((status = ANY (ARRAY['Pending'::text, 'Approved'::text, 'Rejected'::text, 'Completed'::text])))
);


--
-- TOC entry 469 (class 1259 OID 19177)
-- Name: order_cancellations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.order_cancellations ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.order_cancellations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 433 (class 1259 OID 18521)
-- Name: order_fulfillment_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_fulfillment_history (
    id bigint NOT NULL,
    fulfillment_id bigint NOT NULL,
    previous_location_id bigint,
    new_location_id bigint,
    previous_status text,
    new_status text,
    event_type text NOT NULL,
    performed_by bigint,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_fulfillment_history_event_check CHECK ((event_type = ANY (ARRAY['Created'::text, 'Location Assigned'::text, 'Location Reassigned'::text, 'Store Accepted'::text, 'Preparation Started'::text, 'Ready for Pickup'::text, 'Shipped'::text, 'Completed'::text, 'Cancelled'::text])))
);


--
-- TOC entry 432 (class 1259 OID 18520)
-- Name: order_fulfillment_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.order_fulfillment_history ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.order_fulfillment_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 431 (class 1259 OID 18479)
-- Name: order_fulfillments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_fulfillments (
    id bigint NOT NULL,
    sale_id bigint NOT NULL,
    location_id bigint NOT NULL,
    fulfillment_method text NOT NULL,
    status text NOT NULL,
    tracking_number text,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_at timestamp with time zone,
    ready_at timestamp with time zone,
    shipped_at timestamp with time zone,
    completed_at timestamp with time zone,
    accepted_by bigint,
    prepared_by bigint,
    completed_by bigint,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_fulfillments_method_check CHECK ((fulfillment_method = ANY (ARRAY['Delivery'::text, 'Click & Collect'::text]))),
    CONSTRAINT order_fulfillments_status_check CHECK ((status = ANY (ARRAY['Pending Store Acceptance'::text, 'Ready to Pick & Pack'::text, 'Ready for Pickup'::text, 'Shipped'::text, 'Completed'::text, 'Cancelled'::text])))
);


--
-- TOC entry 430 (class 1259 OID 18478)
-- Name: order_fulfillments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.order_fulfillments ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.order_fulfillments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 427 (class 1259 OID 18425)
-- Name: payment_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_transactions (
    id bigint NOT NULL,
    sale_id bigint NOT NULL,
    payment_method text NOT NULL,
    provider text,
    amount numeric(12,2) NOT NULL,
    status text DEFAULT 'Pending'::text NOT NULL,
    reference_number text,
    expires_at timestamp with time zone,
    paid_at timestamp with time zone,
    recorded_by bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_transactions_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT payment_transactions_method_check CHECK ((payment_method = ANY (ARRAY['Cash'::text, 'Card'::text, 'E-wallet'::text, 'Bank Transfer'::text, 'QR Payment'::text, 'Over-the-Counter'::text, 'COD'::text, 'Other'::text]))),
    CONSTRAINT payment_transactions_paid_at_check CHECK (((status <> 'Successful'::text) OR (paid_at IS NOT NULL))),
    CONSTRAINT payment_transactions_status_check CHECK ((status = ANY (ARRAY['Pending'::text, 'Successful'::text, 'Failed'::text, 'Expired'::text])))
);


--
-- TOC entry 426 (class 1259 OID 18424)
-- Name: payment_transactions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.payment_transactions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.payment_transactions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 445 (class 1259 OID 18705)
-- Name: pos_receipt_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.pos_receipt_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- TOC entry 393 (class 1259 OID 17754)
-- Name: product_activities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_activities (
    product_id bigint NOT NULL,
    activity_id bigint NOT NULL
);


--
-- TOC entry 394 (class 1259 OID 17769)
-- Name: product_audiences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_audiences (
    product_id bigint NOT NULL,
    audience text NOT NULL,
    CONSTRAINT product_audiences_audience_check CHECK ((audience = ANY (ARRAY['Men'::text, 'Women'::text, 'Kids'::text, 'Unisex'::text])))
);


--
-- TOC entry 396 (class 1259 OID 17783)
-- Name: product_variants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_variants (
    id bigint NOT NULL,
    product_id bigint NOT NULL,
    sku text NOT NULL,
    size text,
    color text,
    material text,
    price numeric(12,2) NOT NULL,
    stock_quantity integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    attributes jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT product_variants_price_check CHECK ((price >= (0)::numeric)),
    CONSTRAINT product_variants_stock_quantity_check CHECK ((stock_quantity >= 0))
);


--
-- TOC entry 395 (class 1259 OID 17782)
-- Name: product_variants_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.product_variants ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.product_variants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 392 (class 1259 OID 17732)
-- Name: products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.products (
    id bigint NOT NULL,
    department_id bigint NOT NULL,
    brand_id bigint,
    name text NOT NULL,
    slug text NOT NULL,
    description text,
    image_url text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- TOC entry 391 (class 1259 OID 17731)
-- Name: products_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.products ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.products_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 402 (class 1259 OID 17854)
-- Name: purchase_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_items (
    id bigint NOT NULL,
    purchase_id bigint NOT NULL,
    variant_id bigint NOT NULL,
    quantity integer NOT NULL,
    unit_cost numeric(12,2) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    received_quantity integer DEFAULT 0 NOT NULL,
    CONSTRAINT purchase_items_check CHECK (((received_quantity >= 0) AND (received_quantity <= quantity))),
    CONSTRAINT purchase_items_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT purchase_items_unit_cost_check CHECK ((unit_cost >= (0)::numeric))
);


--
-- TOC entry 401 (class 1259 OID 17853)
-- Name: purchase_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.purchase_items ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.purchase_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 444 (class 1259 OID 18700)
-- Name: purchase_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.purchase_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- TOC entry 423 (class 1259 OID 18344)
-- Name: purchase_receipt_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_receipt_items (
    id bigint NOT NULL,
    receipt_id bigint NOT NULL,
    purchase_item_id bigint NOT NULL,
    variant_id bigint NOT NULL,
    quantity_received integer NOT NULL,
    unit_cost numeric(12,2) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT purchase_receipt_items_quantity_received_check CHECK ((quantity_received > 0)),
    CONSTRAINT purchase_receipt_items_unit_cost_check CHECK ((unit_cost >= (0)::numeric))
);


--
-- TOC entry 422 (class 1259 OID 18343)
-- Name: purchase_receipt_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.purchase_receipt_items ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.purchase_receipt_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 421 (class 1259 OID 18317)
-- Name: purchase_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_receipts (
    id bigint NOT NULL,
    purchase_id bigint NOT NULL,
    location_id bigint NOT NULL,
    receipt_number text NOT NULL,
    received_by bigint,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- TOC entry 420 (class 1259 OID 18316)
-- Name: purchase_receipts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.purchase_receipts ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.purchase_receipts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 400 (class 1259 OID 17835)
-- Name: purchases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchases (
    id bigint NOT NULL,
    supplier_id bigint,
    purchase_number text NOT NULL,
    purchase_date date DEFAULT CURRENT_DATE NOT NULL,
    status text DEFAULT 'Draft'::text NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    created_by bigint,
    updated_by bigint,
    submitted_by bigint,
    cancelled_by bigint,
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT purchases_status_check CHECK ((status = ANY (ARRAY['Draft'::text, 'Ordered'::text, 'Partially Received'::text, 'Received'::text, 'Cancelled'::text])))
);


--
-- TOC entry 399 (class 1259 OID 17834)
-- Name: purchases_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.purchases ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.purchases_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 449 (class 1259 OID 18849)
-- Name: refund_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.refund_transactions (
    id bigint NOT NULL,
    return_id bigint,
    payment_transaction_id bigint NOT NULL,
    amount numeric(12,2) NOT NULL,
    refund_method text NOT NULL,
    reference_number text,
    status text DEFAULT 'Pending'::text NOT NULL,
    processed_by bigint,
    processed_at timestamp with time zone,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    cancellation_id bigint,
    CONSTRAINT refund_transactions_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT refund_transactions_refund_method_check CHECK ((refund_method = ANY (ARRAY['Cash'::text, 'Card'::text, 'E-wallet'::text, 'Bank Transfer'::text, 'QR Payment'::text, 'Over-the-Counter'::text, 'Other'::text]))),
    CONSTRAINT refund_transactions_source_check CHECK (((return_id IS NOT NULL) <> (cancellation_id IS NOT NULL))),
    CONSTRAINT refund_transactions_status_check CHECK ((status = ANY (ARRAY['Pending'::text, 'Successful'::text, 'Failed'::text]))),
    CONSTRAINT refund_transactions_successful_check CHECK (((status <> 'Successful'::text) OR (processed_at IS NOT NULL)))
);


--
-- TOC entry 448 (class 1259 OID 18848)
-- Name: refund_transactions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.refund_transactions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.refund_transactions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 468 (class 1259 OID 19138)
-- Name: return_condition_inventory_stock; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.return_condition_inventory_stock (
    id bigint NOT NULL,
    variant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    inventory_condition text NOT NULL,
    quantity integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT return_condition_inventory_stock_inventory_condition_check CHECK ((inventory_condition = ANY (ARRAY['Clearance'::text, 'Rework'::text, 'Quarantine'::text, 'Damaged'::text]))),
    CONSTRAINT return_condition_inventory_stock_quantity_check CHECK ((quantity >= 0))
);


--
-- TOC entry 467 (class 1259 OID 19137)
-- Name: return_condition_inventory_stock_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.return_condition_inventory_stock ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.return_condition_inventory_stock_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 466 (class 1259 OID 19096)
-- Name: return_disposition_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.return_disposition_ledger (
    id bigint NOT NULL,
    disposition_id bigint NOT NULL,
    variant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    quantity integer NOT NULL,
    inventory_condition text NOT NULL,
    movement_type text NOT NULL,
    notes text,
    recorded_by bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT return_disposition_ledger_inventory_condition_check CHECK ((inventory_condition = ANY (ARRAY['Sellable'::text, 'Clearance'::text, 'Rework'::text, 'Quarantine'::text, 'Damaged'::text, 'Written Off'::text]))),
    CONSTRAINT return_disposition_ledger_movement_type_check CHECK ((movement_type = ANY (ARRAY['Return Receipt'::text, 'Return Restock'::text, 'Clearance Transfer'::text, 'Rework Transfer'::text, 'Supplier Return'::text, 'Write-Off'::text, 'Scrap'::text]))),
    CONSTRAINT return_disposition_ledger_quantity_check CHECK ((quantity > 0))
);


--
-- TOC entry 465 (class 1259 OID 19095)
-- Name: return_disposition_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.return_disposition_ledger ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.return_disposition_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 460 (class 1259 OID 19015)
-- Name: return_dispositions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.return_dispositions (
    id bigint NOT NULL,
    inspection_id bigint NOT NULL,
    disposition_type text NOT NULL,
    destination_location_id bigint,
    markdown_percentage numeric(5,2),
    reason text,
    processed_by bigint NOT NULL,
    processed_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT return_dispositions_disposition_type_check CHECK ((disposition_type = ANY (ARRAY['Sellable'::text, 'Open-Box Clearance'::text, 'Rework'::text, 'Return to Vendor'::text, 'Write-Off'::text, 'Scrap'::text, 'Courier Damage Claim'::text, 'Quarantine'::text]))),
    CONSTRAINT return_dispositions_markdown_percentage_check CHECK (((markdown_percentage IS NULL) OR ((markdown_percentage >= (0)::numeric) AND (markdown_percentage <= (100)::numeric))))
);


--
-- TOC entry 459 (class 1259 OID 19014)
-- Name: return_dispositions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.return_dispositions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.return_dispositions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 458 (class 1259 OID 18990)
-- Name: return_inspections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.return_inspections (
    id bigint NOT NULL,
    receipt_item_id bigint NOT NULL,
    grade text NOT NULL,
    responsibility text NOT NULL,
    return_eligibility text NOT NULL,
    findings text NOT NULL,
    evidence_urls text[] DEFAULT '{}'::text[] NOT NULL,
    inspected_by bigint NOT NULL,
    inspected_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    violates_return_conditions boolean DEFAULT false NOT NULL,
    CONSTRAINT return_inspections_grade_check CHECK ((grade = ANY (ARRAY['A'::text, 'B'::text, 'C'::text]))),
    CONSTRAINT return_inspections_responsibility_check CHECK ((responsibility = ANY (ARRAY['Manufacturing Defect'::text, 'Courier Damage'::text, 'Seller Damage'::text, 'Buyer Damage'::text, 'Change of Mind'::text, 'Undetermined'::text]))),
    CONSTRAINT return_inspections_return_eligibility_check CHECK ((return_eligibility = ANY (ARRAY['Eligible'::text, 'Rejected'::text, 'Requires Manager Review'::text])))
);


--
-- TOC entry 457 (class 1259 OID 18989)
-- Name: return_inspections_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.return_inspections ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.return_inspections_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 452 (class 1259 OID 18898)
-- Name: return_item_cost_layer_restorations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.return_item_cost_layer_restorations (
    id bigint NOT NULL,
    return_item_id bigint NOT NULL,
    sale_item_cost_layer_id bigint NOT NULL,
    location_id bigint NOT NULL,
    quantity integer NOT NULL,
    restored_cost_layer_id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT return_item_cost_layer_restorations_quantity_check CHECK ((quantity > 0))
);


--
-- TOC entry 451 (class 1259 OID 18897)
-- Name: return_item_cost_layer_restorations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.return_item_cost_layer_restorations ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.return_item_cost_layer_restorations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 414 (class 1259 OID 17967)
-- Name: return_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.return_items (
    id bigint NOT NULL,
    return_id bigint NOT NULL,
    sale_item_id bigint NOT NULL,
    quantity integer NOT NULL,
    condition text,
    restock boolean DEFAULT false NOT NULL,
    restock_location_id bigint,
    disposition_processed_at timestamp with time zone,
    disposition_processed_by bigint,
    CONSTRAINT return_items_quantity_check CHECK ((quantity > 0))
);


--
-- TOC entry 413 (class 1259 OID 17966)
-- Name: return_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.return_items ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.return_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 450 (class 1259 OID 18883)
-- Name: return_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.return_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- TOC entry 456 (class 1259 OID 18968)
-- Name: return_receipt_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.return_receipt_items (
    id bigint NOT NULL,
    receipt_id bigint NOT NULL,
    return_item_id bigint NOT NULL,
    quantity_received integer NOT NULL,
    received_condition text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT return_receipt_items_quantity_received_check CHECK ((quantity_received > 0))
);


--
-- TOC entry 455 (class 1259 OID 18967)
-- Name: return_receipt_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.return_receipt_items ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.return_receipt_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 454 (class 1259 OID 18937)
-- Name: return_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.return_receipts (
    id bigint NOT NULL,
    return_id bigint NOT NULL,
    receiving_location_id bigint NOT NULL,
    receipt_number text NOT NULL,
    return_channel text NOT NULL,
    tracking_number text,
    received_by bigint NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'Received'::text NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT return_receipts_return_channel_check CHECK ((return_channel = ANY (ARRAY['In-Store Drop-Off'::text, 'Courier Return'::text, 'Return-to-Sender'::text]))),
    CONSTRAINT return_receipts_status_check CHECK ((status = ANY (ARRAY['Received'::text, 'Pending Inspection'::text, 'Inspected'::text, 'Completed'::text])))
);


--
-- TOC entry 453 (class 1259 OID 18936)
-- Name: return_receipts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.return_receipts ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.return_receipts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 412 (class 1259 OID 17947)
-- Name: returns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.returns (
    id bigint NOT NULL,
    sale_id bigint NOT NULL,
    return_number text NOT NULL,
    return_date timestamp with time zone DEFAULT now() NOT NULL,
    reason text,
    status text DEFAULT 'Pending'::text NOT NULL,
    refund_amount numeric(12,2) DEFAULT 0 NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT returns_status_check CHECK ((status = ANY (ARRAY['Pending'::text, 'Approved'::text, 'Rejected'::text, 'Completed'::text])))
);


--
-- TOC entry 411 (class 1259 OID 17946)
-- Name: returns_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.returns ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.returns_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 447 (class 1259 OID 18820)
-- Name: sale_item_cost_layers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sale_item_cost_layers (
    id bigint NOT NULL,
    sale_item_id bigint NOT NULL,
    cost_layer_id bigint NOT NULL,
    quantity integer NOT NULL,
    unit_cost numeric(12,2) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sale_item_cost_layers_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT sale_item_cost_layers_unit_cost_check CHECK ((unit_cost >= (0)::numeric))
);


--
-- TOC entry 446 (class 1259 OID 18819)
-- Name: sale_item_cost_layers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.sale_item_cost_layers ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.sale_item_cost_layers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 410 (class 1259 OID 17928)
-- Name: sale_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sale_items (
    id bigint NOT NULL,
    sale_id bigint NOT NULL,
    variant_id bigint NOT NULL,
    quantity integer NOT NULL,
    unit_price numeric(12,2) NOT NULL,
    subtotal numeric(12,2) NOT NULL,
    CONSTRAINT sale_items_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT sale_items_subtotal_check CHECK ((subtotal >= (0)::numeric)),
    CONSTRAINT sale_items_unit_price_check CHECK ((unit_price >= (0)::numeric))
);


--
-- TOC entry 409 (class 1259 OID 17927)
-- Name: sale_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.sale_items ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.sale_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 408 (class 1259 OID 17904)
-- Name: sales; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales (
    id bigint NOT NULL,
    customer_id bigint,
    order_number text NOT NULL,
    order_date timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'Pending'::text NOT NULL,
    payment_method text,
    payment_status text DEFAULT 'Unpaid'::text NOT NULL,
    subtotal numeric(12,2) DEFAULT 0 NOT NULL,
    discount numeric(12,2) DEFAULT 0 NOT NULL,
    total_amount numeric(12,2) DEFAULT 0 NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    sales_channel text,
    fulfillment_method text,
    shipping_address text,
    delivery_fee numeric(12,2) DEFAULT 0 NOT NULL,
    tax_rate numeric(5,4) DEFAULT 0 NOT NULL,
    tax_amount numeric(12,2) DEFAULT 0 NOT NULL,
    created_by bigint,
    CONSTRAINT sales_channel_check CHECK (((sales_channel IS NULL) OR (sales_channel = ANY (ARRAY['Online'::text, 'Walk-in'::text])))),
    CONSTRAINT sales_delivery_fee_check CHECK ((delivery_fee >= (0)::numeric)),
    CONSTRAINT sales_fulfillment_method_check CHECK (((fulfillment_method IS NULL) OR (fulfillment_method = ANY (ARRAY['Delivery'::text, 'Click & Collect'::text])))),
    CONSTRAINT sales_payment_status_check CHECK ((payment_status = ANY (ARRAY['Unpaid'::text, 'Paid'::text, 'Refunded'::text]))),
    CONSTRAINT sales_status_check CHECK ((status = ANY (ARRAY['Pending'::text, 'Confirmed'::text, 'Processing'::text, 'Ready for Pickup'::text, 'Completed'::text, 'Cancelled'::text]))),
    CONSTRAINT sales_tax_amount_check CHECK ((tax_amount >= (0)::numeric)),
    CONSTRAINT sales_tax_rate_check CHECK (((tax_rate >= (0)::numeric) AND (tax_rate <= (1)::numeric)))
);


--
-- TOC entry 407 (class 1259 OID 17903)
-- Name: sales_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.sales ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.sales_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 416 (class 1259 OID 17994)
-- Name: staff; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff (
    id bigint NOT NULL,
    full_name text NOT NULL,
    email text NOT NULL,
    role text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    auth_user_id uuid,
    CONSTRAINT staff_role_check CHECK ((role = ANY (ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text, 'Sales Staff'::text])))
);


--
-- TOC entry 415 (class 1259 OID 17993)
-- Name: staff_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.staff ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.staff_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 462 (class 1259 OID 19045)
-- Name: supplier_return_claims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.supplier_return_claims (
    id bigint NOT NULL,
    disposition_id bigint NOT NULL,
    supplier_id bigint NOT NULL,
    claim_number text,
    claim_type text NOT NULL,
    claim_amount numeric(12,2),
    status text DEFAULT 'Pending'::text NOT NULL,
    resolution_notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT supplier_return_claims_claim_amount_check CHECK (((claim_amount IS NULL) OR (claim_amount >= (0)::numeric))),
    CONSTRAINT supplier_return_claims_claim_type_check CHECK ((claim_type = ANY (ARRAY['Replacement'::text, 'Credit Memo'::text]))),
    CONSTRAINT supplier_return_claims_status_check CHECK ((status = ANY (ARRAY['Pending'::text, 'Submitted'::text, 'Approved'::text, 'Rejected'::text, 'Resolved'::text])))
);


--
-- TOC entry 461 (class 1259 OID 19044)
-- Name: supplier_return_claims_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.supplier_return_claims ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.supplier_return_claims_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 398 (class 1259 OID 17825)
-- Name: suppliers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.suppliers (
    id bigint NOT NULL,
    name text NOT NULL,
    contact_person text,
    phone text,
    email text,
    address text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- TOC entry 397 (class 1259 OID 17824)
-- Name: suppliers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.suppliers ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.suppliers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- TOC entry 4134 (class 2606 OID 17687)
-- Name: activities activities_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_name_key UNIQUE (name);


--
-- TOC entry 4136 (class 2606 OID 17685)
-- Name: activities activities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_pkey PRIMARY KEY (id);


--
-- TOC entry 4138 (class 2606 OID 17689)
-- Name: activities activities_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_slug_key UNIQUE (slug);


--
-- TOC entry 4140 (class 2606 OID 17694)
-- Name: activity_classification_map activity_classification_map_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_classification_map
    ADD CONSTRAINT activity_classification_map_pkey PRIMARY KEY (activity_id, classification_id);


--
-- TOC entry 4128 (class 2606 OID 17675)
-- Name: activity_classifications activity_classifications_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_classifications
    ADD CONSTRAINT activity_classifications_name_key UNIQUE (name);


--
-- TOC entry 4130 (class 2606 OID 17673)
-- Name: activity_classifications activity_classifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_classifications
    ADD CONSTRAINT activity_classifications_pkey PRIMARY KEY (id);


--
-- TOC entry 4132 (class 2606 OID 17677)
-- Name: activity_classifications activity_classifications_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_classifications
    ADD CONSTRAINT activity_classifications_slug_key UNIQUE (slug);


--
-- TOC entry 4142 (class 2606 OID 17730)
-- Name: brands brands_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_name_key UNIQUE (name);


--
-- TOC entry 4144 (class 2606 OID 17728)
-- Name: brands brands_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_pkey PRIMARY KEY (id);


--
-- TOC entry 4263 (class 2606 OID 18684)
-- Name: business_settings business_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_settings
    ADD CONSTRAINT business_settings_pkey PRIMARY KEY (id);


--
-- TOC entry 4305 (class 2606 OID 19089)
-- Name: courier_damage_claims courier_damage_claims_claim_reference_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courier_damage_claims
    ADD CONSTRAINT courier_damage_claims_claim_reference_key UNIQUE (claim_reference);


--
-- TOC entry 4307 (class 2606 OID 19087)
-- Name: courier_damage_claims courier_damage_claims_disposition_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courier_damage_claims
    ADD CONSTRAINT courier_damage_claims_disposition_id_key UNIQUE (disposition_id);


--
-- TOC entry 4309 (class 2606 OID 19085)
-- Name: courier_damage_claims courier_damage_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courier_damage_claims
    ADD CONSTRAINT courier_damage_claims_pkey PRIMARY KEY (id);


--
-- TOC entry 4170 (class 2606 OID 18104)
-- Name: customers customers_auth_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_auth_user_id_key UNIQUE (auth_user_id);


--
-- TOC entry 4172 (class 2606 OID 17902)
-- Name: customers customers_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_email_key UNIQUE (email);


--
-- TOC entry 4174 (class 2606 OID 17900)
-- Name: customers customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (id);


--
-- TOC entry 4122 (class 2606 OID 17663)
-- Name: departments departments_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_name_key UNIQUE (name);


--
-- TOC entry 4124 (class 2606 OID 17661)
-- Name: departments departments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_pkey PRIMARY KEY (id);


--
-- TOC entry 4126 (class 2606 OID 17665)
-- Name: departments departments_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_slug_key UNIQUE (slug);


--
-- TOC entry 4251 (class 2606 OID 18600)
-- Name: discount_code_brands discount_code_brands_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_code_brands
    ADD CONSTRAINT discount_code_brands_pkey PRIMARY KEY (discount_code_id, brand_id);


--
-- TOC entry 4254 (class 2606 OID 18615)
-- Name: discount_code_departments discount_code_departments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_code_departments
    ADD CONSTRAINT discount_code_departments_pkey PRIMARY KEY (discount_code_id, department_id);


--
-- TOC entry 4248 (class 2606 OID 18585)
-- Name: discount_code_products discount_code_products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_code_products
    ADD CONSTRAINT discount_code_products_pkey PRIMARY KEY (discount_code_id, product_id);


--
-- TOC entry 4244 (class 2606 OID 18580)
-- Name: discount_codes discount_codes_code_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_code_unique UNIQUE (code);


--
-- TOC entry 4246 (class 2606 OID 18578)
-- Name: discount_codes discount_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_pkey PRIMARY KEY (id);


--
-- TOC entry 4257 (class 2606 OID 18637)
-- Name: discount_redemptions discount_redemptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_redemptions
    ADD CONSTRAINT discount_redemptions_pkey PRIMARY KEY (id);


--
-- TOC entry 4259 (class 2606 OID 18639)
-- Name: discount_redemptions discount_redemptions_sale_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_redemptions
    ADD CONSTRAINT discount_redemptions_sale_id_key UNIQUE (sale_id);


--
-- TOC entry 4220 (class 2606 OID 18378)
-- Name: inventory_cost_layers inventory_cost_layers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_pkey PRIMARY KEY (id);


--
-- TOC entry 4222 (class 2606 OID 18380)
-- Name: inventory_cost_layers inventory_cost_layers_receipt_item_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_receipt_item_id_key UNIQUE (receipt_item_id);


--
-- TOC entry 4199 (class 2606 OID 18273)
-- Name: inventory_locations inventory_locations_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_locations
    ADD CONSTRAINT inventory_locations_code_key UNIQUE (code);


--
-- TOC entry 4201 (class 2606 OID 18271)
-- Name: inventory_locations inventory_locations_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_locations
    ADD CONSTRAINT inventory_locations_name_key UNIQUE (name);


--
-- TOC entry 4203 (class 2606 OID 18269)
-- Name: inventory_locations inventory_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_locations
    ADD CONSTRAINT inventory_locations_pkey PRIMARY KEY (id);


--
-- TOC entry 4168 (class 2606 OID 17882)
-- Name: inventory_movements inventory_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_pkey PRIMARY KEY (id);


--
-- TOC entry 4232 (class 2606 OID 18463)
-- Name: inventory_reservations inventory_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_reservations
    ADD CONSTRAINT inventory_reservations_pkey PRIMARY KEY (id);


--
-- TOC entry 4206 (class 2606 OID 18284)
-- Name: inventory_stock inventory_stock_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_stock
    ADD CONSTRAINT inventory_stock_pkey PRIMARY KEY (variant_id, location_id);


--
-- TOC entry 4320 (class 2606 OID 19188)
-- Name: order_cancellations order_cancellations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_cancellations
    ADD CONSTRAINT order_cancellations_pkey PRIMARY KEY (id);


--
-- TOC entry 4322 (class 2606 OID 19190)
-- Name: order_cancellations order_cancellations_sale_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_cancellations
    ADD CONSTRAINT order_cancellations_sale_id_key UNIQUE (sale_id);


--
-- TOC entry 4242 (class 2606 OID 18529)
-- Name: order_fulfillment_history order_fulfillment_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillment_history
    ADD CONSTRAINT order_fulfillment_history_pkey PRIMARY KEY (id);


--
-- TOC entry 4237 (class 2606 OID 18489)
-- Name: order_fulfillments order_fulfillments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillments
    ADD CONSTRAINT order_fulfillments_pkey PRIMARY KEY (id);


--
-- TOC entry 4239 (class 2606 OID 18491)
-- Name: order_fulfillments order_fulfillments_sale_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillments
    ADD CONSTRAINT order_fulfillments_sale_id_key UNIQUE (sale_id);


--
-- TOC entry 4226 (class 2606 OID 18437)
-- Name: payment_transactions payment_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_transactions
    ADD CONSTRAINT payment_transactions_pkey PRIMARY KEY (id);


--
-- TOC entry 4150 (class 2606 OID 17758)
-- Name: product_activities product_activities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_activities
    ADD CONSTRAINT product_activities_pkey PRIMARY KEY (product_id, activity_id);


--
-- TOC entry 4152 (class 2606 OID 17776)
-- Name: product_audiences product_audiences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_audiences
    ADD CONSTRAINT product_audiences_pkey PRIMARY KEY (product_id, audience);


--
-- TOC entry 4154 (class 2606 OID 17794)
-- Name: product_variants product_variants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_variants
    ADD CONSTRAINT product_variants_pkey PRIMARY KEY (id);


--
-- TOC entry 4156 (class 2606 OID 17796)
-- Name: product_variants product_variants_sku_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_variants
    ADD CONSTRAINT product_variants_sku_key UNIQUE (sku);


--
-- TOC entry 4146 (class 2606 OID 17741)
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- TOC entry 4148 (class 2606 OID 17743)
-- Name: products products_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_slug_key UNIQUE (slug);


--
-- TOC entry 4164 (class 2606 OID 17861)
-- Name: purchase_items purchase_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_items
    ADD CONSTRAINT purchase_items_pkey PRIMARY KEY (id);


--
-- TOC entry 4214 (class 2606 OID 18351)
-- Name: purchase_receipt_items purchase_receipt_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_receipt_items
    ADD CONSTRAINT purchase_receipt_items_pkey PRIMARY KEY (id);


--
-- TOC entry 4216 (class 2606 OID 18353)
-- Name: purchase_receipt_items purchase_receipt_items_receipt_id_purchase_item_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_receipt_items
    ADD CONSTRAINT purchase_receipt_items_receipt_id_purchase_item_id_key UNIQUE (receipt_id, purchase_item_id);


--
-- TOC entry 4209 (class 2606 OID 18325)
-- Name: purchase_receipts purchase_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_receipts
    ADD CONSTRAINT purchase_receipts_pkey PRIMARY KEY (id);


--
-- TOC entry 4211 (class 2606 OID 18327)
-- Name: purchase_receipts purchase_receipts_receipt_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_receipts
    ADD CONSTRAINT purchase_receipts_receipt_number_key UNIQUE (receipt_number);


--
-- TOC entry 4160 (class 2606 OID 17845)
-- Name: purchases purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchases
    ADD CONSTRAINT purchases_pkey PRIMARY KEY (id);


--
-- TOC entry 4162 (class 2606 OID 17847)
-- Name: purchases purchases_purchase_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchases
    ADD CONSTRAINT purchases_purchase_number_key UNIQUE (purchase_number);


--
-- TOC entry 4275 (class 2606 OID 18861)
-- Name: refund_transactions refund_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refund_transactions
    ADD CONSTRAINT refund_transactions_pkey PRIMARY KEY (id);


--
-- TOC entry 4315 (class 2606 OID 19148)
-- Name: return_condition_inventory_stock return_condition_inventory_stock_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_condition_inventory_stock
    ADD CONSTRAINT return_condition_inventory_stock_pkey PRIMARY KEY (id);


--
-- TOC entry 4317 (class 2606 OID 19150)
-- Name: return_condition_inventory_stock return_condition_stock_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_condition_inventory_stock
    ADD CONSTRAINT return_condition_stock_unique UNIQUE (variant_id, location_id, inventory_condition);


--
-- TOC entry 4312 (class 2606 OID 19106)
-- Name: return_disposition_ledger return_disposition_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_disposition_ledger
    ADD CONSTRAINT return_disposition_ledger_pkey PRIMARY KEY (id);


--
-- TOC entry 4295 (class 2606 OID 19027)
-- Name: return_dispositions return_dispositions_inspection_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_dispositions
    ADD CONSTRAINT return_dispositions_inspection_id_key UNIQUE (inspection_id);


--
-- TOC entry 4297 (class 2606 OID 19025)
-- Name: return_dispositions return_dispositions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_dispositions
    ADD CONSTRAINT return_dispositions_pkey PRIMARY KEY (id);


--
-- TOC entry 4292 (class 2606 OID 19002)
-- Name: return_inspections return_inspections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_inspections
    ADD CONSTRAINT return_inspections_pkey PRIMARY KEY (id);


--
-- TOC entry 4278 (class 2606 OID 18904)
-- Name: return_item_cost_layer_restorations return_item_cost_layer_restorations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_item_cost_layer_restorations
    ADD CONSTRAINT return_item_cost_layer_restorations_pkey PRIMARY KEY (id);


--
-- TOC entry 4280 (class 2606 OID 18906)
-- Name: return_item_cost_layer_restorations return_item_cost_layer_restorations_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_item_cost_layer_restorations
    ADD CONSTRAINT return_item_cost_layer_restorations_unique UNIQUE (return_item_id, sale_item_cost_layer_id);


--
-- TOC entry 4191 (class 2606 OID 17975)
-- Name: return_items return_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_items
    ADD CONSTRAINT return_items_pkey PRIMARY KEY (id);


--
-- TOC entry 4287 (class 2606 OID 18976)
-- Name: return_receipt_items return_receipt_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_receipt_items
    ADD CONSTRAINT return_receipt_items_pkey PRIMARY KEY (id);


--
-- TOC entry 4289 (class 2606 OID 18978)
-- Name: return_receipt_items return_receipt_items_return_item_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_receipt_items
    ADD CONSTRAINT return_receipt_items_return_item_id_key UNIQUE (return_item_id);


--
-- TOC entry 4283 (class 2606 OID 18948)
-- Name: return_receipts return_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_receipts
    ADD CONSTRAINT return_receipts_pkey PRIMARY KEY (id);


--
-- TOC entry 4285 (class 2606 OID 18950)
-- Name: return_receipts return_receipts_receipt_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_receipts
    ADD CONSTRAINT return_receipts_receipt_number_key UNIQUE (receipt_number);


--
-- TOC entry 4186 (class 2606 OID 17958)
-- Name: returns returns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.returns
    ADD CONSTRAINT returns_pkey PRIMARY KEY (id);


--
-- TOC entry 4188 (class 2606 OID 17960)
-- Name: returns returns_return_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.returns
    ADD CONSTRAINT returns_return_number_key UNIQUE (return_number);


--
-- TOC entry 4267 (class 2606 OID 18827)
-- Name: sale_item_cost_layers sale_item_cost_layers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_item_cost_layers
    ADD CONSTRAINT sale_item_cost_layers_pkey PRIMARY KEY (id);


--
-- TOC entry 4269 (class 2606 OID 18829)
-- Name: sale_item_cost_layers sale_item_cost_layers_sale_item_layer_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_item_cost_layers
    ADD CONSTRAINT sale_item_cost_layers_sale_item_layer_key UNIQUE (sale_item_id, cost_layer_id);


--
-- TOC entry 4182 (class 2606 OID 18451)
-- Name: sale_items sale_items_id_sale_variant_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_items
    ADD CONSTRAINT sale_items_id_sale_variant_key UNIQUE (id, sale_id, variant_id);


--
-- TOC entry 4184 (class 2606 OID 17935)
-- Name: sale_items sale_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_items
    ADD CONSTRAINT sale_items_pkey PRIMARY KEY (id);


--
-- TOC entry 4177 (class 2606 OID 17921)
-- Name: sales sales_order_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales
    ADD CONSTRAINT sales_order_number_key UNIQUE (order_number);


--
-- TOC entry 4179 (class 2606 OID 17919)
-- Name: sales sales_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales
    ADD CONSTRAINT sales_pkey PRIMARY KEY (id);


--
-- TOC entry 4193 (class 2606 OID 18097)
-- Name: staff staff_auth_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff
    ADD CONSTRAINT staff_auth_user_id_key UNIQUE (auth_user_id);


--
-- TOC entry 4195 (class 2606 OID 18005)
-- Name: staff staff_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff
    ADD CONSTRAINT staff_email_key UNIQUE (email);


--
-- TOC entry 4197 (class 2606 OID 18003)
-- Name: staff staff_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff
    ADD CONSTRAINT staff_pkey PRIMARY KEY (id);


--
-- TOC entry 4299 (class 2606 OID 19061)
-- Name: supplier_return_claims supplier_return_claims_claim_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplier_return_claims
    ADD CONSTRAINT supplier_return_claims_claim_number_key UNIQUE (claim_number);


--
-- TOC entry 4301 (class 2606 OID 19059)
-- Name: supplier_return_claims supplier_return_claims_disposition_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplier_return_claims
    ADD CONSTRAINT supplier_return_claims_disposition_id_key UNIQUE (disposition_id);


--
-- TOC entry 4303 (class 2606 OID 19057)
-- Name: supplier_return_claims supplier_return_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplier_return_claims
    ADD CONSTRAINT supplier_return_claims_pkey PRIMARY KEY (id);


--
-- TOC entry 4158 (class 2606 OID 17833)
-- Name: suppliers suppliers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.suppliers
    ADD CONSTRAINT suppliers_pkey PRIMARY KEY (id);


--
-- TOC entry 4264 (class 1259 OID 18685)
-- Name: idx_business_settings_one_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_business_settings_one_active ON public.business_settings USING btree (is_active) WHERE (is_active = true);


--
-- TOC entry 4252 (class 1259 OID 18656)
-- Name: idx_discount_code_brands_brand; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_discount_code_brands_brand ON public.discount_code_brands USING btree (brand_id);


--
-- TOC entry 4255 (class 1259 OID 18657)
-- Name: idx_discount_code_departments_department; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_discount_code_departments_department ON public.discount_code_departments USING btree (department_id);


--
-- TOC entry 4249 (class 1259 OID 18655)
-- Name: idx_discount_code_products_product; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_discount_code_products_product ON public.discount_code_products USING btree (product_id);


--
-- TOC entry 4260 (class 1259 OID 18658)
-- Name: idx_discount_redemptions_code_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_discount_redemptions_code_status ON public.discount_redemptions USING btree (discount_code_id, status);


--
-- TOC entry 4261 (class 1259 OID 18659)
-- Name: idx_discount_redemptions_customer_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_discount_redemptions_customer_status ON public.discount_redemptions USING btree (discount_code_id, customer_id, status);


--
-- TOC entry 4240 (class 1259 OID 18550)
-- Name: idx_fulfillment_history_fulfillment; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fulfillment_history_fulfillment ON public.order_fulfillment_history USING btree (fulfillment_id, created_at);


--
-- TOC entry 4217 (class 1259 OID 18396)
-- Name: idx_inventory_cost_layers_fifo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_inventory_cost_layers_fifo ON public.inventory_cost_layers USING btree (variant_id, location_id, received_at, id) WHERE (quantity_remaining > 0);


--
-- TOC entry 4218 (class 1259 OID 18817)
-- Name: idx_inventory_cost_layers_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_inventory_cost_layers_source ON public.inventory_cost_layers USING btree (source_cost_layer_id) WHERE (source_cost_layer_id IS NOT NULL);


--
-- TOC entry 4165 (class 1259 OID 18314)
-- Name: idx_inventory_movements_location; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_inventory_movements_location ON public.inventory_movements USING btree (location_id);


--
-- TOC entry 4166 (class 1259 OID 18315)
-- Name: idx_inventory_movements_variant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_inventory_movements_variant_created ON public.inventory_movements USING btree (variant_id, created_at);


--
-- TOC entry 4227 (class 1259 OID 18476)
-- Name: idx_inventory_reservations_active_location; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_inventory_reservations_active_location ON public.inventory_reservations USING btree (location_id, variant_id) WHERE (status = 'Active'::text);


--
-- TOC entry 4228 (class 1259 OID 18477)
-- Name: idx_inventory_reservations_one_active_per_item; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_inventory_reservations_one_active_per_item ON public.inventory_reservations USING btree (sale_item_id) WHERE (status = 'Active'::text);


--
-- TOC entry 4229 (class 1259 OID 18474)
-- Name: idx_inventory_reservations_sale; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_inventory_reservations_sale ON public.inventory_reservations USING btree (sale_id);


--
-- TOC entry 4230 (class 1259 OID 18475)
-- Name: idx_inventory_reservations_sale_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_inventory_reservations_sale_item ON public.inventory_reservations USING btree (sale_item_id);


--
-- TOC entry 4204 (class 1259 OID 18295)
-- Name: idx_inventory_stock_location_variant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_inventory_stock_location_variant ON public.inventory_stock USING btree (location_id, variant_id);


--
-- TOC entry 4318 (class 1259 OID 19206)
-- Name: idx_order_cancellations_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_order_cancellations_status ON public.order_cancellations USING btree (status);


--
-- TOC entry 4233 (class 1259 OID 18517)
-- Name: idx_order_fulfillments_location_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_order_fulfillments_location_status ON public.order_fulfillments USING btree (location_id, status);


--
-- TOC entry 4234 (class 1259 OID 18518)
-- Name: idx_order_fulfillments_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_order_fulfillments_status ON public.order_fulfillments USING btree (status);


--
-- TOC entry 4235 (class 1259 OID 18519)
-- Name: idx_order_fulfillments_tracking; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_order_fulfillments_tracking ON public.order_fulfillments USING btree (tracking_number) WHERE (tracking_number IS NOT NULL);


--
-- TOC entry 4223 (class 1259 OID 18448)
-- Name: idx_payment_transactions_sale; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_transactions_sale ON public.payment_transactions USING btree (sale_id);


--
-- TOC entry 4224 (class 1259 OID 18449)
-- Name: idx_payment_transactions_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_transactions_status ON public.payment_transactions USING btree (status);


--
-- TOC entry 4212 (class 1259 OID 18398)
-- Name: idx_purchase_receipt_items_purchase_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_purchase_receipt_items_purchase_item ON public.purchase_receipt_items USING btree (purchase_item_id);


--
-- TOC entry 4207 (class 1259 OID 18397)
-- Name: idx_purchase_receipts_purchase; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_purchase_receipts_purchase ON public.purchase_receipts USING btree (purchase_id);


--
-- TOC entry 4270 (class 1259 OID 19213)
-- Name: idx_refund_transactions_cancellation; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_refund_transactions_cancellation ON public.refund_transactions USING btree (cancellation_id);


--
-- TOC entry 4271 (class 1259 OID 18878)
-- Name: idx_refund_transactions_payment; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_refund_transactions_payment ON public.refund_transactions USING btree (payment_transaction_id);


--
-- TOC entry 4272 (class 1259 OID 18877)
-- Name: idx_refund_transactions_return; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_refund_transactions_return ON public.refund_transactions USING btree (return_id);


--
-- TOC entry 4273 (class 1259 OID 18879)
-- Name: idx_refund_transactions_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_refund_transactions_status ON public.refund_transactions USING btree (status);


--
-- TOC entry 4313 (class 1259 OID 19161)
-- Name: idx_return_condition_stock_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_return_condition_stock_lookup ON public.return_condition_inventory_stock USING btree (variant_id, location_id, inventory_condition);


--
-- TOC entry 4310 (class 1259 OID 19127)
-- Name: idx_return_disposition_ledger_variant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_return_disposition_ledger_variant ON public.return_disposition_ledger USING btree (variant_id, location_id);


--
-- TOC entry 4293 (class 1259 OID 19043)
-- Name: idx_return_dispositions_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_return_dispositions_type ON public.return_dispositions USING btree (disposition_type);


--
-- TOC entry 4290 (class 1259 OID 19013)
-- Name: idx_return_inspections_receipt_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_return_inspections_receipt_item ON public.return_inspections USING btree (receipt_item_id, inspected_at DESC);


--
-- TOC entry 4189 (class 1259 OID 18880)
-- Name: idx_return_items_sale_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_return_items_sale_item ON public.return_items USING btree (sale_item_id);


--
-- TOC entry 4281 (class 1259 OID 18966)
-- Name: idx_return_receipts_return; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_return_receipts_return ON public.return_receipts USING btree (return_id);


--
-- TOC entry 4276 (class 1259 OID 18927)
-- Name: idx_return_restorations_return_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_return_restorations_return_item ON public.return_item_cost_layer_restorations USING btree (return_item_id);


--
-- TOC entry 4265 (class 1259 OID 18840)
-- Name: idx_sale_item_cost_layers_cost_layer; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sale_item_cost_layers_cost_layer ON public.sale_item_cost_layers USING btree (cost_layer_id);


--
-- TOC entry 4180 (class 1259 OID 18423)
-- Name: idx_sale_items_sale; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sale_items_sale ON public.sale_items USING btree (sale_id);


--
-- TOC entry 4175 (class 1259 OID 18422)
-- Name: idx_sales_customer_order_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sales_customer_order_date ON public.sales USING btree (customer_id, order_date DESC) WHERE (customer_id IS NOT NULL);


--
-- TOC entry 4422 (class 2620 OID 18299)
-- Name: inventory_locations after_inventory_location_changed; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER after_inventory_location_changed AFTER INSERT OR UPDATE ON public.inventory_locations FOR EACH ROW EXECUTE FUNCTION public.initialize_location_inventory();


--
-- TOC entry 4419 (class 2620 OID 18297)
-- Name: product_variants after_product_variant_created; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER after_product_variant_created AFTER INSERT ON public.product_variants FOR EACH ROW EXECUTE FUNCTION public.initialize_variant_inventory();


--
-- TOC entry 4427 (class 2620 OID 18552)
-- Name: order_fulfillment_history prevent_fulfillment_history_changes; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER prevent_fulfillment_history_changes BEFORE DELETE OR UPDATE ON public.order_fulfillment_history FOR EACH ROW EXECUTE FUNCTION public.prevent_fulfillment_history_changes();


--
-- TOC entry 4426 (class 2620 OID 18401)
-- Name: purchase_receipt_items prevent_purchase_receipt_item_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER prevent_purchase_receipt_item_mutation BEFORE DELETE OR UPDATE ON public.purchase_receipt_items FOR EACH ROW EXECUTE FUNCTION public.prevent_receipt_history_mutation();


--
-- TOC entry 4425 (class 2620 OID 18400)
-- Name: purchase_receipts prevent_purchase_receipt_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER prevent_purchase_receipt_mutation BEFORE DELETE OR UPDATE ON public.purchase_receipts FOR EACH ROW EXECUTE FUNCTION public.prevent_receipt_history_mutation();


--
-- TOC entry 4423 (class 2620 OID 18809)
-- Name: inventory_stock sync_product_variant_stock_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_product_variant_stock_trigger AFTER INSERT OR DELETE OR UPDATE ON public.inventory_stock FOR EACH ROW EXECUTE FUNCTION public.sync_product_variant_stock();


--
-- TOC entry 4428 (class 2620 OID 19273)
-- Name: business_settings trg_omnispace_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_omnispace_set_updated_at BEFORE UPDATE ON public.business_settings FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();


--
-- TOC entry 4430 (class 2620 OID 19274)
-- Name: courier_damage_claims trg_omnispace_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_omnispace_set_updated_at BEFORE UPDATE ON public.courier_damage_claims FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();


--
-- TOC entry 4424 (class 2620 OID 19275)
-- Name: inventory_stock trg_omnispace_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_omnispace_set_updated_at BEFORE UPDATE ON public.inventory_stock FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();


--
-- TOC entry 4418 (class 2620 OID 19276)
-- Name: products trg_omnispace_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_omnispace_set_updated_at BEFORE UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();


--
-- TOC entry 4420 (class 2620 OID 19277)
-- Name: purchases trg_omnispace_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_omnispace_set_updated_at BEFORE UPDATE ON public.purchases FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();


--
-- TOC entry 4431 (class 2620 OID 19278)
-- Name: return_condition_inventory_stock trg_omnispace_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_omnispace_set_updated_at BEFORE UPDATE ON public.return_condition_inventory_stock FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();


--
-- TOC entry 4429 (class 2620 OID 19279)
-- Name: supplier_return_claims trg_omnispace_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_omnispace_set_updated_at BEFORE UPDATE ON public.supplier_return_claims FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();


--
-- TOC entry 4421 (class 2620 OID 18882)
-- Name: return_items trg_validate_return_item; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_validate_return_item BEFORE INSERT OR UPDATE ON public.return_items FOR EACH ROW EXECUTE FUNCTION public.validate_return_item();


--
-- TOC entry 4323 (class 2606 OID 17695)
-- Name: activity_classification_map activity_classification_map_activity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_classification_map
    ADD CONSTRAINT activity_classification_map_activity_id_fkey FOREIGN KEY (activity_id) REFERENCES public.activities(id) ON DELETE CASCADE;


--
-- TOC entry 4324 (class 2606 OID 17700)
-- Name: activity_classification_map activity_classification_map_classification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_classification_map
    ADD CONSTRAINT activity_classification_map_classification_id_fkey FOREIGN KEY (classification_id) REFERENCES public.activity_classifications(id) ON DELETE CASCADE;


--
-- TOC entry 4408 (class 2606 OID 19090)
-- Name: courier_damage_claims courier_damage_claims_disposition_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courier_damage_claims
    ADD CONSTRAINT courier_damage_claims_disposition_id_fkey FOREIGN KEY (disposition_id) REFERENCES public.return_dispositions(id) ON DELETE RESTRICT;


--
-- TOC entry 4341 (class 2606 OID 18105)
-- Name: customers customers_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- TOC entry 4379 (class 2606 OID 18606)
-- Name: discount_code_brands discount_code_brands_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_code_brands
    ADD CONSTRAINT discount_code_brands_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.brands(id) ON DELETE RESTRICT;


--
-- TOC entry 4380 (class 2606 OID 18601)
-- Name: discount_code_brands discount_code_brands_discount_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_code_brands
    ADD CONSTRAINT discount_code_brands_discount_code_id_fkey FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id) ON DELETE RESTRICT;


--
-- TOC entry 4381 (class 2606 OID 18621)
-- Name: discount_code_departments discount_code_departments_department_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_code_departments
    ADD CONSTRAINT discount_code_departments_department_id_fkey FOREIGN KEY (department_id) REFERENCES public.departments(id) ON DELETE RESTRICT;


--
-- TOC entry 4382 (class 2606 OID 18616)
-- Name: discount_code_departments discount_code_departments_discount_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_code_departments
    ADD CONSTRAINT discount_code_departments_discount_code_id_fkey FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id) ON DELETE RESTRICT;


--
-- TOC entry 4377 (class 2606 OID 18586)
-- Name: discount_code_products discount_code_products_discount_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_code_products
    ADD CONSTRAINT discount_code_products_discount_code_id_fkey FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id) ON DELETE RESTRICT;


--
-- TOC entry 4378 (class 2606 OID 18591)
-- Name: discount_code_products discount_code_products_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_code_products
    ADD CONSTRAINT discount_code_products_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE RESTRICT;


--
-- TOC entry 4383 (class 2606 OID 18650)
-- Name: discount_redemptions discount_redemptions_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_redemptions
    ADD CONSTRAINT discount_redemptions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE RESTRICT;


--
-- TOC entry 4384 (class 2606 OID 18640)
-- Name: discount_redemptions discount_redemptions_discount_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_redemptions
    ADD CONSTRAINT discount_redemptions_discount_code_id_fkey FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id) ON DELETE RESTRICT;


--
-- TOC entry 4385 (class 2606 OID 18645)
-- Name: discount_redemptions discount_redemptions_sale_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_redemptions
    ADD CONSTRAINT discount_redemptions_sale_id_fkey FOREIGN KEY (sale_id) REFERENCES public.sales(id) ON DELETE RESTRICT;


--
-- TOC entry 4360 (class 2606 OID 18391)
-- Name: inventory_cost_layers inventory_cost_layers_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4361 (class 2606 OID 18381)
-- Name: inventory_cost_layers inventory_cost_layers_receipt_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_receipt_item_id_fkey FOREIGN KEY (receipt_item_id) REFERENCES public.purchase_receipt_items(id) ON DELETE RESTRICT;


--
-- TOC entry 4362 (class 2606 OID 18811)
-- Name: inventory_cost_layers inventory_cost_layers_source_layer_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_source_layer_fkey FOREIGN KEY (source_cost_layer_id) REFERENCES public.inventory_cost_layers(id) ON DELETE RESTRICT;


--
-- TOC entry 4363 (class 2606 OID 18386)
-- Name: inventory_cost_layers inventory_cost_layers_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_cost_layers
    ADD CONSTRAINT inventory_cost_layers_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.product_variants(id) ON DELETE RESTRICT;


--
-- TOC entry 4338 (class 2606 OID 18309)
-- Name: inventory_movements inventory_movements_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4339 (class 2606 OID 19230)
-- Name: inventory_movements inventory_movements_performed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- TOC entry 4340 (class 2606 OID 17883)
-- Name: inventory_movements inventory_movements_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_movements
    ADD CONSTRAINT inventory_movements_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.product_variants(id);


--
-- TOC entry 4366 (class 2606 OID 18464)
-- Name: inventory_reservations inventory_reservations_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_reservations
    ADD CONSTRAINT inventory_reservations_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4367 (class 2606 OID 18469)
-- Name: inventory_reservations inventory_reservations_sale_item_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_reservations
    ADD CONSTRAINT inventory_reservations_sale_item_fk FOREIGN KEY (sale_item_id, sale_id, variant_id) REFERENCES public.sale_items(id, sale_id, variant_id) ON DELETE RESTRICT;


--
-- TOC entry 4352 (class 2606 OID 18290)
-- Name: inventory_stock inventory_stock_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_stock
    ADD CONSTRAINT inventory_stock_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4353 (class 2606 OID 18285)
-- Name: inventory_stock inventory_stock_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_stock
    ADD CONSTRAINT inventory_stock_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.product_variants(id) ON DELETE CASCADE;


--
-- TOC entry 4415 (class 2606 OID 19201)
-- Name: order_cancellations order_cancellations_processed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_cancellations
    ADD CONSTRAINT order_cancellations_processed_by_fkey FOREIGN KEY (processed_by) REFERENCES public.staff(id) ON DELETE RESTRICT;


--
-- TOC entry 4416 (class 2606 OID 19196)
-- Name: order_cancellations order_cancellations_requested_by_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_cancellations
    ADD CONSTRAINT order_cancellations_requested_by_customer_id_fkey FOREIGN KEY (requested_by_customer_id) REFERENCES public.customers(id) ON DELETE RESTRICT;


--
-- TOC entry 4417 (class 2606 OID 19191)
-- Name: order_cancellations order_cancellations_sale_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_cancellations
    ADD CONSTRAINT order_cancellations_sale_id_fkey FOREIGN KEY (sale_id) REFERENCES public.sales(id) ON DELETE RESTRICT;


--
-- TOC entry 4373 (class 2606 OID 18530)
-- Name: order_fulfillment_history order_fulfillment_history_fulfillment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillment_history
    ADD CONSTRAINT order_fulfillment_history_fulfillment_id_fkey FOREIGN KEY (fulfillment_id) REFERENCES public.order_fulfillments(id) ON DELETE RESTRICT;


--
-- TOC entry 4374 (class 2606 OID 18540)
-- Name: order_fulfillment_history order_fulfillment_history_new_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillment_history
    ADD CONSTRAINT order_fulfillment_history_new_location_id_fkey FOREIGN KEY (new_location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4375 (class 2606 OID 18545)
-- Name: order_fulfillment_history order_fulfillment_history_performed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillment_history
    ADD CONSTRAINT order_fulfillment_history_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES public.staff(id) ON DELETE RESTRICT;


--
-- TOC entry 4376 (class 2606 OID 18535)
-- Name: order_fulfillment_history order_fulfillment_history_previous_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillment_history
    ADD CONSTRAINT order_fulfillment_history_previous_location_id_fkey FOREIGN KEY (previous_location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4368 (class 2606 OID 18502)
-- Name: order_fulfillments order_fulfillments_accepted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillments
    ADD CONSTRAINT order_fulfillments_accepted_by_fkey FOREIGN KEY (accepted_by) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- TOC entry 4369 (class 2606 OID 18512)
-- Name: order_fulfillments order_fulfillments_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillments
    ADD CONSTRAINT order_fulfillments_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- TOC entry 4370 (class 2606 OID 18497)
-- Name: order_fulfillments order_fulfillments_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillments
    ADD CONSTRAINT order_fulfillments_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4371 (class 2606 OID 18507)
-- Name: order_fulfillments order_fulfillments_prepared_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillments
    ADD CONSTRAINT order_fulfillments_prepared_by_fkey FOREIGN KEY (prepared_by) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- TOC entry 4372 (class 2606 OID 18492)
-- Name: order_fulfillments order_fulfillments_sale_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillments
    ADD CONSTRAINT order_fulfillments_sale_id_fkey FOREIGN KEY (sale_id) REFERENCES public.sales(id) ON DELETE RESTRICT;


--
-- TOC entry 4364 (class 2606 OID 18443)
-- Name: payment_transactions payment_transactions_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_transactions
    ADD CONSTRAINT payment_transactions_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- TOC entry 4365 (class 2606 OID 18438)
-- Name: payment_transactions payment_transactions_sale_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_transactions
    ADD CONSTRAINT payment_transactions_sale_id_fkey FOREIGN KEY (sale_id) REFERENCES public.sales(id) ON DELETE RESTRICT;


--
-- TOC entry 4327 (class 2606 OID 17764)
-- Name: product_activities product_activities_activity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_activities
    ADD CONSTRAINT product_activities_activity_id_fkey FOREIGN KEY (activity_id) REFERENCES public.activities(id) ON DELETE CASCADE;


--
-- TOC entry 4328 (class 2606 OID 17759)
-- Name: product_activities product_activities_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_activities
    ADD CONSTRAINT product_activities_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- TOC entry 4329 (class 2606 OID 17777)
-- Name: product_audiences product_audiences_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_audiences
    ADD CONSTRAINT product_audiences_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- TOC entry 4330 (class 2606 OID 17797)
-- Name: product_variants product_variants_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_variants
    ADD CONSTRAINT product_variants_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- TOC entry 4325 (class 2606 OID 17749)
-- Name: products products_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.brands(id);


--
-- TOC entry 4326 (class 2606 OID 17744)
-- Name: products products_department_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_department_id_fkey FOREIGN KEY (department_id) REFERENCES public.departments(id);


--
-- TOC entry 4336 (class 2606 OID 17862)
-- Name: purchase_items purchase_items_purchase_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_items
    ADD CONSTRAINT purchase_items_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES public.purchases(id) ON DELETE CASCADE;


--
-- TOC entry 4337 (class 2606 OID 17867)
-- Name: purchase_items purchase_items_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_items
    ADD CONSTRAINT purchase_items_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.product_variants(id);


--
-- TOC entry 4357 (class 2606 OID 18359)
-- Name: purchase_receipt_items purchase_receipt_items_purchase_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_receipt_items
    ADD CONSTRAINT purchase_receipt_items_purchase_item_id_fkey FOREIGN KEY (purchase_item_id) REFERENCES public.purchase_items(id) ON DELETE RESTRICT;


--
-- TOC entry 4358 (class 2606 OID 18354)
-- Name: purchase_receipt_items purchase_receipt_items_receipt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_receipt_items
    ADD CONSTRAINT purchase_receipt_items_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES public.purchase_receipts(id) ON DELETE RESTRICT;


--
-- TOC entry 4359 (class 2606 OID 18364)
-- Name: purchase_receipt_items purchase_receipt_items_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_receipt_items
    ADD CONSTRAINT purchase_receipt_items_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.product_variants(id) ON DELETE RESTRICT;


--
-- TOC entry 4354 (class 2606 OID 18333)
-- Name: purchase_receipts purchase_receipts_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_receipts
    ADD CONSTRAINT purchase_receipts_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4355 (class 2606 OID 18328)
-- Name: purchase_receipts purchase_receipts_purchase_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_receipts
    ADD CONSTRAINT purchase_receipts_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES public.purchases(id) ON DELETE RESTRICT;


--
-- TOC entry 4356 (class 2606 OID 18338)
-- Name: purchase_receipts purchase_receipts_received_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_receipts
    ADD CONSTRAINT purchase_receipts_received_by_fkey FOREIGN KEY (received_by) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- TOC entry 4331 (class 2606 OID 19250)
-- Name: purchases purchases_cancelled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchases
    ADD CONSTRAINT purchases_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- TOC entry 4332 (class 2606 OID 19235)
-- Name: purchases purchases_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchases
    ADD CONSTRAINT purchases_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- TOC entry 4333 (class 2606 OID 19245)
-- Name: purchases purchases_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchases
    ADD CONSTRAINT purchases_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- TOC entry 4334 (class 2606 OID 17848)
-- Name: purchases purchases_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchases
    ADD CONSTRAINT purchases_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id);


--
-- TOC entry 4335 (class 2606 OID 19240)
-- Name: purchases purchases_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchases
    ADD CONSTRAINT purchases_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- TOC entry 4388 (class 2606 OID 19207)
-- Name: refund_transactions refund_transactions_cancellation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refund_transactions
    ADD CONSTRAINT refund_transactions_cancellation_id_fkey FOREIGN KEY (cancellation_id) REFERENCES public.order_cancellations(id) ON DELETE RESTRICT;


--
-- TOC entry 4389 (class 2606 OID 18867)
-- Name: refund_transactions refund_transactions_payment_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refund_transactions
    ADD CONSTRAINT refund_transactions_payment_transaction_id_fkey FOREIGN KEY (payment_transaction_id) REFERENCES public.payment_transactions(id) ON DELETE RESTRICT;


--
-- TOC entry 4390 (class 2606 OID 18872)
-- Name: refund_transactions refund_transactions_processed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refund_transactions
    ADD CONSTRAINT refund_transactions_processed_by_fkey FOREIGN KEY (processed_by) REFERENCES public.staff(id) ON DELETE RESTRICT;


--
-- TOC entry 4391 (class 2606 OID 18862)
-- Name: refund_transactions refund_transactions_return_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refund_transactions
    ADD CONSTRAINT refund_transactions_return_id_fkey FOREIGN KEY (return_id) REFERENCES public.returns(id) ON DELETE RESTRICT;


--
-- TOC entry 4413 (class 2606 OID 19156)
-- Name: return_condition_inventory_stock return_condition_inventory_stock_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_condition_inventory_stock
    ADD CONSTRAINT return_condition_inventory_stock_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4414 (class 2606 OID 19151)
-- Name: return_condition_inventory_stock return_condition_inventory_stock_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_condition_inventory_stock
    ADD CONSTRAINT return_condition_inventory_stock_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.product_variants(id) ON DELETE RESTRICT;


--
-- TOC entry 4409 (class 2606 OID 19107)
-- Name: return_disposition_ledger return_disposition_ledger_disposition_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_disposition_ledger
    ADD CONSTRAINT return_disposition_ledger_disposition_id_fkey FOREIGN KEY (disposition_id) REFERENCES public.return_dispositions(id) ON DELETE RESTRICT;


--
-- TOC entry 4410 (class 2606 OID 19117)
-- Name: return_disposition_ledger return_disposition_ledger_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_disposition_ledger
    ADD CONSTRAINT return_disposition_ledger_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4411 (class 2606 OID 19122)
-- Name: return_disposition_ledger return_disposition_ledger_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_disposition_ledger
    ADD CONSTRAINT return_disposition_ledger_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.staff(id) ON DELETE RESTRICT;


--
-- TOC entry 4412 (class 2606 OID 19112)
-- Name: return_disposition_ledger return_disposition_ledger_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_disposition_ledger
    ADD CONSTRAINT return_disposition_ledger_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.product_variants(id) ON DELETE RESTRICT;


--
-- TOC entry 4403 (class 2606 OID 19033)
-- Name: return_dispositions return_dispositions_destination_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_dispositions
    ADD CONSTRAINT return_dispositions_destination_location_id_fkey FOREIGN KEY (destination_location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4404 (class 2606 OID 19028)
-- Name: return_dispositions return_dispositions_inspection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_dispositions
    ADD CONSTRAINT return_dispositions_inspection_id_fkey FOREIGN KEY (inspection_id) REFERENCES public.return_inspections(id) ON DELETE RESTRICT;


--
-- TOC entry 4405 (class 2606 OID 19038)
-- Name: return_dispositions return_dispositions_processed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_dispositions
    ADD CONSTRAINT return_dispositions_processed_by_fkey FOREIGN KEY (processed_by) REFERENCES public.staff(id) ON DELETE RESTRICT;


--
-- TOC entry 4401 (class 2606 OID 19008)
-- Name: return_inspections return_inspections_inspected_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_inspections
    ADD CONSTRAINT return_inspections_inspected_by_fkey FOREIGN KEY (inspected_by) REFERENCES public.staff(id) ON DELETE RESTRICT;


--
-- TOC entry 4402 (class 2606 OID 19003)
-- Name: return_inspections return_inspections_receipt_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_inspections
    ADD CONSTRAINT return_inspections_receipt_item_id_fkey FOREIGN KEY (receipt_item_id) REFERENCES public.return_receipt_items(id) ON DELETE RESTRICT;


--
-- TOC entry 4392 (class 2606 OID 18912)
-- Name: return_item_cost_layer_restorations return_item_cost_layer_restoration_sale_item_cost_layer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_item_cost_layer_restorations
    ADD CONSTRAINT return_item_cost_layer_restoration_sale_item_cost_layer_id_fkey FOREIGN KEY (sale_item_cost_layer_id) REFERENCES public.sale_item_cost_layers(id) ON DELETE RESTRICT;


--
-- TOC entry 4393 (class 2606 OID 18917)
-- Name: return_item_cost_layer_restorations return_item_cost_layer_restorations_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_item_cost_layer_restorations
    ADD CONSTRAINT return_item_cost_layer_restorations_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4394 (class 2606 OID 18922)
-- Name: return_item_cost_layer_restorations return_item_cost_layer_restorations_restored_cost_layer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_item_cost_layer_restorations
    ADD CONSTRAINT return_item_cost_layer_restorations_restored_cost_layer_id_fkey FOREIGN KEY (restored_cost_layer_id) REFERENCES public.inventory_cost_layers(id) ON DELETE RESTRICT;


--
-- TOC entry 4395 (class 2606 OID 18907)
-- Name: return_item_cost_layer_restorations return_item_cost_layer_restorations_return_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_item_cost_layer_restorations
    ADD CONSTRAINT return_item_cost_layer_restorations_return_item_id_fkey FOREIGN KEY (return_item_id) REFERENCES public.return_items(id) ON DELETE RESTRICT;


--
-- TOC entry 4347 (class 2606 OID 18892)
-- Name: return_items return_items_disposition_processed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_items
    ADD CONSTRAINT return_items_disposition_processed_by_fkey FOREIGN KEY (disposition_processed_by) REFERENCES public.staff(id) ON DELETE RESTRICT;


--
-- TOC entry 4348 (class 2606 OID 18887)
-- Name: return_items return_items_restock_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_items
    ADD CONSTRAINT return_items_restock_location_id_fkey FOREIGN KEY (restock_location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4349 (class 2606 OID 17976)
-- Name: return_items return_items_return_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_items
    ADD CONSTRAINT return_items_return_id_fkey FOREIGN KEY (return_id) REFERENCES public.returns(id) ON DELETE CASCADE;


--
-- TOC entry 4350 (class 2606 OID 17981)
-- Name: return_items return_items_sale_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_items
    ADD CONSTRAINT return_items_sale_item_id_fkey FOREIGN KEY (sale_item_id) REFERENCES public.sale_items(id);


--
-- TOC entry 4399 (class 2606 OID 18979)
-- Name: return_receipt_items return_receipt_items_receipt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_receipt_items
    ADD CONSTRAINT return_receipt_items_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES public.return_receipts(id) ON DELETE RESTRICT;


--
-- TOC entry 4400 (class 2606 OID 18984)
-- Name: return_receipt_items return_receipt_items_return_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_receipt_items
    ADD CONSTRAINT return_receipt_items_return_item_id_fkey FOREIGN KEY (return_item_id) REFERENCES public.return_items(id) ON DELETE RESTRICT;


--
-- TOC entry 4396 (class 2606 OID 18961)
-- Name: return_receipts return_receipts_received_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_receipts
    ADD CONSTRAINT return_receipts_received_by_fkey FOREIGN KEY (received_by) REFERENCES public.staff(id) ON DELETE RESTRICT;


--
-- TOC entry 4397 (class 2606 OID 18956)
-- Name: return_receipts return_receipts_receiving_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_receipts
    ADD CONSTRAINT return_receipts_receiving_location_id_fkey FOREIGN KEY (receiving_location_id) REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;


--
-- TOC entry 4398 (class 2606 OID 18951)
-- Name: return_receipts return_receipts_return_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.return_receipts
    ADD CONSTRAINT return_receipts_return_id_fkey FOREIGN KEY (return_id) REFERENCES public.returns(id) ON DELETE RESTRICT;


--
-- TOC entry 4346 (class 2606 OID 17961)
-- Name: returns returns_sale_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.returns
    ADD CONSTRAINT returns_sale_id_fkey FOREIGN KEY (sale_id) REFERENCES public.sales(id);


--
-- TOC entry 4386 (class 2606 OID 18835)
-- Name: sale_item_cost_layers sale_item_cost_layers_cost_layer_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_item_cost_layers
    ADD CONSTRAINT sale_item_cost_layers_cost_layer_fkey FOREIGN KEY (cost_layer_id) REFERENCES public.inventory_cost_layers(id) ON DELETE RESTRICT;


--
-- TOC entry 4387 (class 2606 OID 18830)
-- Name: sale_item_cost_layers sale_item_cost_layers_sale_item_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_item_cost_layers
    ADD CONSTRAINT sale_item_cost_layers_sale_item_fkey FOREIGN KEY (sale_item_id) REFERENCES public.sale_items(id) ON DELETE RESTRICT;


--
-- TOC entry 4344 (class 2606 OID 17936)
-- Name: sale_items sale_items_sale_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_items
    ADD CONSTRAINT sale_items_sale_id_fkey FOREIGN KEY (sale_id) REFERENCES public.sales(id) ON DELETE CASCADE;


--
-- TOC entry 4345 (class 2606 OID 17941)
-- Name: sale_items sale_items_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_items
    ADD CONSTRAINT sale_items_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.product_variants(id);


--
-- TOC entry 4342 (class 2606 OID 18412)
-- Name: sales sales_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales
    ADD CONSTRAINT sales_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff(id) ON DELETE SET NULL;


--
-- TOC entry 4343 (class 2606 OID 17922)
-- Name: sales sales_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales
    ADD CONSTRAINT sales_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id);


--
-- TOC entry 4351 (class 2606 OID 18098)
-- Name: staff staff_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff
    ADD CONSTRAINT staff_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- TOC entry 4406 (class 2606 OID 19062)
-- Name: supplier_return_claims supplier_return_claims_disposition_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplier_return_claims
    ADD CONSTRAINT supplier_return_claims_disposition_id_fkey FOREIGN KEY (disposition_id) REFERENCES public.return_dispositions(id) ON DELETE RESTRICT;


--
-- TOC entry 4407 (class 2606 OID 19067)
-- Name: supplier_return_claims supplier_return_claims_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplier_return_claims
    ADD CONSTRAINT supplier_return_claims_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id) ON DELETE RESTRICT;


--
-- TOC entry 4665 (class 3256 OID 18686)
-- Name: business_settings Active staff can view business settings; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Active staff can view business settings" ON public.business_settings FOR SELECT TO authenticated USING (( SELECT public.is_active_staff() AS is_active_staff));


--
-- TOC entry 4662 (class 3256 OID 18664)
-- Name: discount_code_brands Active staff can view discount brand targets; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Active staff can view discount brand targets" ON public.discount_code_brands FOR SELECT TO authenticated USING (( SELECT public.is_active_staff() AS is_active_staff));


--
-- TOC entry 4660 (class 3256 OID 18662)
-- Name: discount_codes Active staff can view discount codes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Active staff can view discount codes" ON public.discount_codes FOR SELECT TO authenticated USING (( SELECT public.is_active_staff() AS is_active_staff));


--
-- TOC entry 4663 (class 3256 OID 18665)
-- Name: discount_code_departments Active staff can view discount department targets; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Active staff can view discount department targets" ON public.discount_code_departments FOR SELECT TO authenticated USING (( SELECT public.is_active_staff() AS is_active_staff));


--
-- TOC entry 4661 (class 3256 OID 18663)
-- Name: discount_code_products Active staff can view discount product targets; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Active staff can view discount product targets" ON public.discount_code_products FOR SELECT TO authenticated USING (( SELECT public.is_active_staff() AS is_active_staff));


--
-- TOC entry 4664 (class 3256 OID 18666)
-- Name: discount_redemptions Active staff can view discount redemptions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Active staff can view discount redemptions" ON public.discount_redemptions FOR SELECT TO authenticated USING (( SELECT public.is_active_staff() AS is_active_staff));


--
-- TOC entry 4639 (class 3256 OID 18210)
-- Name: customers Authorized staff can view customers; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view customers" ON public.customers FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Sales Staff'::text]) AS has_staff_role));


--
-- TOC entry 4640 (class 3256 OID 18555)
-- Name: order_fulfillments Authorized staff can view fulfillment; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view fulfillment" ON public.order_fulfillments FOR SELECT TO authenticated USING (public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text, 'Sales Staff'::text]));


--
-- TOC entry 4645 (class 3256 OID 18556)
-- Name: order_fulfillment_history Authorized staff can view fulfillment history; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view fulfillment history" ON public.order_fulfillment_history FOR SELECT TO authenticated USING (public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text, 'Sales Staff'::text]));


--
-- TOC entry 4657 (class 3256 OID 18408)
-- Name: inventory_cost_layers Authorized staff can view inventory cost layers; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view inventory cost layers" ON public.inventory_cost_layers FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text]) AS has_staff_role));


--
-- TOC entry 4653 (class 3256 OID 18300)
-- Name: inventory_locations Authorized staff can view inventory locations; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view inventory locations" ON public.inventory_locations FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text]) AS has_staff_role));


--
-- TOC entry 4652 (class 3256 OID 18223)
-- Name: inventory_movements Authorized staff can view inventory movements; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view inventory movements" ON public.inventory_movements FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text]) AS has_staff_role));


--
-- TOC entry 4654 (class 3256 OID 18301)
-- Name: inventory_stock Authorized staff can view inventory stock; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view inventory stock" ON public.inventory_stock FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text]) AS has_staff_role));


--
-- TOC entry 4658 (class 3256 OID 18553)
-- Name: payment_transactions Authorized staff can view payments; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view payments" ON public.payment_transactions FOR SELECT TO authenticated USING (public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Sales Staff'::text]));


--
-- TOC entry 4651 (class 3256 OID 18222)
-- Name: purchase_items Authorized staff can view purchase items; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view purchase items" ON public.purchase_items FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text]) AS has_staff_role));


--
-- TOC entry 4656 (class 3256 OID 18407)
-- Name: purchase_receipt_items Authorized staff can view purchase receipt items; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view purchase receipt items" ON public.purchase_receipt_items FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text]) AS has_staff_role));


--
-- TOC entry 4655 (class 3256 OID 18406)
-- Name: purchase_receipts Authorized staff can view purchase receipts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view purchase receipts" ON public.purchase_receipts FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text]) AS has_staff_role));


--
-- TOC entry 4650 (class 3256 OID 18221)
-- Name: purchases Authorized staff can view purchases; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view purchases" ON public.purchases FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text]) AS has_staff_role));


--
-- TOC entry 4659 (class 3256 OID 18554)
-- Name: inventory_reservations Authorized staff can view reservations; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view reservations" ON public.inventory_reservations FOR SELECT TO authenticated USING (public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text]));


--
-- TOC entry 4648 (class 3256 OID 18219)
-- Name: return_items Authorized staff can view return items; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view return items" ON public.return_items FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Sales Staff'::text]) AS has_staff_role));


--
-- TOC entry 4646 (class 3256 OID 18216)
-- Name: returns Authorized staff can view returns; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view returns" ON public.returns FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Sales Staff'::text]) AS has_staff_role));


--
-- TOC entry 4643 (class 3256 OID 18214)
-- Name: sale_items Authorized staff can view sale items; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view sale items" ON public.sale_items FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Sales Staff'::text]) AS has_staff_role));


--
-- TOC entry 4641 (class 3256 OID 18212)
-- Name: sales Authorized staff can view sales; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view sales" ON public.sales FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Sales Staff'::text]) AS has_staff_role));


--
-- TOC entry 4649 (class 3256 OID 18220)
-- Name: suppliers Authorized staff can view suppliers; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Authorized staff can view suppliers" ON public.suppliers FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text, 'Inventory Staff'::text]) AS has_staff_role));


--
-- TOC entry 4638 (class 3256 OID 18209)
-- Name: customers Customers can view their own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Customers can view their own profile" ON public.customers FOR SELECT TO authenticated USING (( SELECT public.owns_customer_record(customers.id) AS owns_customer_record));


--
-- TOC entry 4647 (class 3256 OID 18217)
-- Name: return_items Customers can view their own return items; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Customers can view their own return items" ON public.return_items FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.returns r
     JOIN public.sales s ON ((s.id = r.sale_id)))
  WHERE ((r.id = return_items.return_id) AND ( SELECT public.owns_customer_record(s.customer_id) AS owns_customer_record)))));


--
-- TOC entry 4644 (class 3256 OID 18215)
-- Name: returns Customers can view their own returns; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Customers can view their own returns" ON public.returns FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.sales s
  WHERE ((s.id = returns.sale_id) AND ( SELECT public.owns_customer_record(s.customer_id) AS owns_customer_record)))));


--
-- TOC entry 4642 (class 3256 OID 18213)
-- Name: sale_items Customers can view their own sale items; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Customers can view their own sale items" ON public.sale_items FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.sales s
  WHERE ((s.id = sale_items.sale_id) AND ( SELECT public.owns_customer_record(s.customer_id) AS owns_customer_record)))));


--
-- TOC entry 4626 (class 3256 OID 18211)
-- Name: sales Customers can view their own sales; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Customers can view their own sales" ON public.sales FOR SELECT TO authenticated USING (( SELECT public.owns_customer_record(sales.customer_id) AS owns_customer_record));


--
-- TOC entry 4637 (class 3256 OID 18208)
-- Name: staff Management can view staff directory; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Management can view staff directory" ON public.staff FOR SELECT TO authenticated USING (( SELECT public.has_staff_role(ARRAY['Admin'::text, 'Manager'::text]) AS has_staff_role));


--
-- TOC entry 4634 (class 3256 OID 18205)
-- Name: products Public can view active products; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public can view active products" ON public.products FOR SELECT TO authenticated, anon USING ((is_active = true));


--
-- TOC entry 4635 (class 3256 OID 18206)
-- Name: product_variants Public can view active variants; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public can view active variants" ON public.product_variants FOR SELECT TO authenticated, anon USING (((is_active = true) AND (EXISTS ( SELECT 1
   FROM public.products p
  WHERE ((p.id = product_variants.product_id) AND (p.is_active = true))))));


--
-- TOC entry 4629 (class 3256 OID 18200)
-- Name: activities Public can view activities; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public can view activities" ON public.activities FOR SELECT TO authenticated, anon USING (true);


--
-- TOC entry 4631 (class 3256 OID 18202)
-- Name: activity_classification_map Public can view activity classification map; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public can view activity classification map" ON public.activity_classification_map FOR SELECT TO authenticated, anon USING (true);


--
-- TOC entry 4630 (class 3256 OID 18201)
-- Name: activity_classifications Public can view activity classifications; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public can view activity classifications" ON public.activity_classifications FOR SELECT TO authenticated, anon USING (true);


--
-- TOC entry 4628 (class 3256 OID 18199)
-- Name: brands Public can view brands; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public can view brands" ON public.brands FOR SELECT TO authenticated, anon USING (true);


--
-- TOC entry 4627 (class 3256 OID 18198)
-- Name: departments Public can view departments; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public can view departments" ON public.departments FOR SELECT TO authenticated, anon USING (true);


--
-- TOC entry 4632 (class 3256 OID 18203)
-- Name: product_activities Public can view product activities; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public can view product activities" ON public.product_activities FOR SELECT TO authenticated, anon USING (true);


--
-- TOC entry 4633 (class 3256 OID 18204)
-- Name: product_audiences Public can view product audiences; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public can view product audiences" ON public.product_audiences FOR SELECT TO authenticated, anon USING (true);


--
-- TOC entry 4636 (class 3256 OID 18207)
-- Name: staff Staff can view their own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Staff can view their own profile" ON public.staff FOR SELECT TO authenticated USING (((auth_user_id = ( SELECT auth.uid() AS uid)) AND (is_active = true)));


--
-- TOC entry 4582 (class 0 OID 17679)
-- Dependencies: 387
-- Name: activities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.activities ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4583 (class 0 OID 17690)
-- Dependencies: 388
-- Name: activity_classification_map; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.activity_classification_map ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4581 (class 0 OID 17667)
-- Dependencies: 385
-- Name: activity_classifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.activity_classifications ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4584 (class 0 OID 17721)
-- Dependencies: 390
-- Name: brands; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.brands ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4613 (class 0 OID 18672)
-- Dependencies: 442
-- Name: business_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.business_settings ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4622 (class 0 OID 19073)
-- Dependencies: 464
-- Name: courier_damage_claims; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.courier_damage_claims ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4593 (class 0 OID 17893)
-- Dependencies: 406
-- Name: customers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4580 (class 0 OID 17654)
-- Dependencies: 383
-- Name: departments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4610 (class 0 OID 18596)
-- Dependencies: 437
-- Name: discount_code_brands; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.discount_code_brands ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4611 (class 0 OID 18611)
-- Dependencies: 438
-- Name: discount_code_departments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.discount_code_departments ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4609 (class 0 OID 18581)
-- Dependencies: 436
-- Name: discount_code_products; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.discount_code_products ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4608 (class 0 OID 18559)
-- Dependencies: 435
-- Name: discount_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.discount_codes ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4612 (class 0 OID 18627)
-- Dependencies: 440
-- Name: discount_redemptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.discount_redemptions ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4603 (class 0 OID 18370)
-- Dependencies: 425
-- Name: inventory_cost_layers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_cost_layers ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4599 (class 0 OID 18260)
-- Dependencies: 418
-- Name: inventory_locations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_locations ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4592 (class 0 OID 17873)
-- Dependencies: 404
-- Name: inventory_movements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4605 (class 0 OID 18453)
-- Dependencies: 429
-- Name: inventory_reservations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_reservations ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4600 (class 0 OID 18274)
-- Dependencies: 419
-- Name: inventory_stock; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_stock ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4625 (class 0 OID 19178)
-- Dependencies: 470
-- Name: order_cancellations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_cancellations ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4607 (class 0 OID 18521)
-- Dependencies: 433
-- Name: order_fulfillment_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_fulfillment_history ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4606 (class 0 OID 18479)
-- Dependencies: 431
-- Name: order_fulfillments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_fulfillments ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4604 (class 0 OID 18425)
-- Dependencies: 427
-- Name: payment_transactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4586 (class 0 OID 17754)
-- Dependencies: 393
-- Name: product_activities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_activities ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4587 (class 0 OID 17769)
-- Dependencies: 394
-- Name: product_audiences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_audiences ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4588 (class 0 OID 17783)
-- Dependencies: 396
-- Name: product_variants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4585 (class 0 OID 17732)
-- Dependencies: 392
-- Name: products; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4591 (class 0 OID 17854)
-- Dependencies: 402
-- Name: purchase_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4602 (class 0 OID 18344)
-- Dependencies: 423
-- Name: purchase_receipt_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.purchase_receipt_items ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4601 (class 0 OID 18317)
-- Dependencies: 421
-- Name: purchase_receipts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.purchase_receipts ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4590 (class 0 OID 17835)
-- Dependencies: 400
-- Name: purchases; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4615 (class 0 OID 18849)
-- Dependencies: 449
-- Name: refund_transactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.refund_transactions ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4624 (class 0 OID 19138)
-- Dependencies: 468
-- Name: return_condition_inventory_stock; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.return_condition_inventory_stock ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4623 (class 0 OID 19096)
-- Dependencies: 466
-- Name: return_disposition_ledger; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.return_disposition_ledger ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4620 (class 0 OID 19015)
-- Dependencies: 460
-- Name: return_dispositions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.return_dispositions ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4619 (class 0 OID 18990)
-- Dependencies: 458
-- Name: return_inspections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.return_inspections ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4616 (class 0 OID 18898)
-- Dependencies: 452
-- Name: return_item_cost_layer_restorations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.return_item_cost_layer_restorations ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4597 (class 0 OID 17967)
-- Dependencies: 414
-- Name: return_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.return_items ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4618 (class 0 OID 18968)
-- Dependencies: 456
-- Name: return_receipt_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.return_receipt_items ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4617 (class 0 OID 18937)
-- Dependencies: 454
-- Name: return_receipts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.return_receipts ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4596 (class 0 OID 17947)
-- Dependencies: 412
-- Name: returns; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.returns ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4614 (class 0 OID 18820)
-- Dependencies: 447
-- Name: sale_item_cost_layers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sale_item_cost_layers ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4595 (class 0 OID 17928)
-- Dependencies: 410
-- Name: sale_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4594 (class 0 OID 17904)
-- Dependencies: 408
-- Name: sales; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4598 (class 0 OID 17994)
-- Dependencies: 416
-- Name: staff; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4621 (class 0 OID 19045)
-- Dependencies: 462
-- Name: supplier_return_claims; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.supplier_return_claims ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4589 (class 0 OID 17825)
-- Dependencies: 398
-- Name: suppliers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;

--
-- TOC entry 4673 (class 0 OID 0)
-- Dependencies: 38
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


--
-- TOC entry 4674 (class 0 OID 0)
-- Dependencies: 633
-- Name: FUNCTION adjust_inventory_stock(p_variant_id bigint, p_location_id bigint, p_quantity_change integer, p_staff_id bigint, p_movement_type text, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.adjust_inventory_stock(p_variant_id bigint, p_location_id bigint, p_quantity_change integer, p_staff_id bigint, p_movement_type text, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.adjust_inventory_stock(p_variant_id bigint, p_location_id bigint, p_quantity_change integer, p_staff_id bigint, p_movement_type text, p_notes text) TO service_role;


--
-- TOC entry 4675 (class 0 OID 0)
-- Dependencies: 612
-- Name: FUNCTION approve_return(p_return_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.approve_return(p_return_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.approve_return(p_return_id bigint) TO service_role;


--
-- TOC entry 4676 (class 0 OID 0)
-- Dependencies: 640
-- Name: FUNCTION bulk_create_products(p_products jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.bulk_create_products(p_products jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.bulk_create_products(p_products jsonb) TO service_role;


--
-- TOC entry 4677 (class 0 OID 0)
-- Dependencies: 638
-- Name: FUNCTION cancel_purchase(p_purchase_id bigint, p_staff_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cancel_purchase(p_purchase_id bigint, p_staff_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancel_purchase(p_purchase_id bigint, p_staff_id bigint) TO service_role;


--
-- TOC entry 4678 (class 0 OID 0)
-- Dependencies: 632
-- Name: FUNCTION complete_order_cancellation_refund(p_refund_id bigint, p_processed_by bigint, p_reference_number text, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.complete_order_cancellation_refund(p_refund_id bigint, p_processed_by bigint, p_reference_number text, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_order_cancellation_refund(p_refund_id bigint, p_processed_by bigint, p_reference_number text, p_notes text) TO service_role;


--
-- TOC entry 4679 (class 0 OID 0)
-- Dependencies: 623
-- Name: FUNCTION confirm_online_payment(p_payment_transaction_id bigint, p_reference_number text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.confirm_online_payment(p_payment_transaction_id bigint, p_reference_number text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.confirm_online_payment(p_payment_transaction_id bigint, p_reference_number text) TO service_role;


--
-- TOC entry 4680 (class 0 OID 0)
-- Dependencies: 606
-- Name: FUNCTION create_online_order(p_customer_id bigint, p_items jsonb, p_fulfillment_method text, p_payment_method text, p_shipping_address text, p_discount_code_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_online_order(p_customer_id bigint, p_items jsonb, p_fulfillment_method text, p_payment_method text, p_shipping_address text, p_discount_code_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_online_order(p_customer_id bigint, p_items jsonb, p_fulfillment_method text, p_payment_method text, p_shipping_address text, p_discount_code_id bigint) TO service_role;


--
-- TOC entry 4681 (class 0 OID 0)
-- Dependencies: 608
-- Name: FUNCTION create_pos_sale(p_staff_id bigint, p_location_id bigint, p_items jsonb, p_payment_method text, p_amount_tendered numeric, p_customer_id bigint, p_reference_number text, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_pos_sale(p_staff_id bigint, p_location_id bigint, p_items jsonb, p_payment_method text, p_amount_tendered numeric, p_customer_id bigint, p_reference_number text, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_pos_sale(p_staff_id bigint, p_location_id bigint, p_items jsonb, p_payment_method text, p_amount_tendered numeric, p_customer_id bigint, p_reference_number text, p_notes text) TO service_role;


--
-- TOC entry 4682 (class 0 OID 0)
-- Dependencies: 596
-- Name: FUNCTION create_product(p_department_id bigint, p_brand_id bigint, p_name text, p_slug text, p_description text, p_image_url text, p_audiences text[], p_activity_ids bigint[], p_variants jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_product(p_department_id bigint, p_brand_id bigint, p_name text, p_slug text, p_description text, p_image_url text, p_audiences text[], p_activity_ids bigint[], p_variants jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_product(p_department_id bigint, p_brand_id bigint, p_name text, p_slug text, p_description text, p_image_url text, p_audiences text[], p_activity_ids bigint[], p_variants jsonb) TO service_role;


--
-- TOC entry 4683 (class 0 OID 0)
-- Dependencies: 635
-- Name: FUNCTION create_purchase(p_supplier_id bigint, p_purchase_date date, p_notes text, p_items jsonb, p_staff_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_purchase(p_supplier_id bigint, p_purchase_date date, p_notes text, p_items jsonb, p_staff_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_purchase(p_supplier_id bigint, p_purchase_date date, p_notes text, p_items jsonb, p_staff_id bigint) TO service_role;


--
-- TOC entry 4684 (class 0 OID 0)
-- Dependencies: 611
-- Name: FUNCTION create_return_request(p_sale_id bigint, p_items jsonb, p_reason text, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_return_request(p_sale_id bigint, p_items jsonb, p_reason text, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_return_request(p_sale_id bigint, p_items jsonb, p_reason text, p_notes text) TO service_role;


--
-- TOC entry 4685 (class 0 OID 0)
-- Dependencies: 619
-- Name: FUNCTION create_supplier_return_claim(p_disposition_id bigint, p_supplier_id bigint, p_claim_type text, p_claim_amount numeric); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_supplier_return_claim(p_disposition_id bigint, p_supplier_id bigint, p_claim_type text, p_claim_amount numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_supplier_return_claim(p_disposition_id bigint, p_supplier_id bigint, p_claim_type text, p_claim_amount numeric) TO service_role;


--
-- TOC entry 4686 (class 0 OID 0)
-- Dependencies: 626
-- Name: FUNCTION expire_online_payment(p_payment_transaction_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.expire_online_payment(p_payment_transaction_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.expire_online_payment(p_payment_transaction_id bigint) TO service_role;


--
-- TOC entry 4687 (class 0 OID 0)
-- Dependencies: 625
-- Name: FUNCTION fail_online_payment(p_payment_transaction_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.fail_online_payment(p_payment_transaction_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.fail_online_payment(p_payment_transaction_id bigint) TO service_role;


--
-- TOC entry 4688 (class 0 OID 0)
-- Dependencies: 603
-- Name: FUNCTION finalize_discount_redemption(p_sale_id bigint, p_new_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.finalize_discount_redemption(p_sale_id bigint, p_new_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finalize_discount_redemption(p_sale_id bigint, p_new_status text) TO service_role;


--
-- TOC entry 4689 (class 0 OID 0)
-- Dependencies: 605
-- Name: FUNCTION generate_online_order_number(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.generate_online_order_number() FROM PUBLIC;
GRANT ALL ON FUNCTION public.generate_online_order_number() TO service_role;


--
-- TOC entry 4690 (class 0 OID 0)
-- Dependencies: 607
-- Name: FUNCTION generate_pos_receipt_number(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.generate_pos_receipt_number() FROM PUBLIC;
GRANT ALL ON FUNCTION public.generate_pos_receipt_number() TO service_role;


--
-- TOC entry 4691 (class 0 OID 0)
-- Dependencies: 594
-- Name: FUNCTION has_staff_role(allowed_roles text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.has_staff_role(allowed_roles text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.has_staff_role(allowed_roles text[]) TO service_role;
GRANT ALL ON FUNCTION public.has_staff_role(allowed_roles text[]) TO authenticated;


--
-- TOC entry 4692 (class 0 OID 0)
-- Dependencies: 599
-- Name: FUNCTION initialize_location_inventory(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.initialize_location_inventory() FROM PUBLIC;
GRANT ALL ON FUNCTION public.initialize_location_inventory() TO service_role;


--
-- TOC entry 4693 (class 0 OID 0)
-- Dependencies: 598
-- Name: FUNCTION initialize_variant_inventory(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.initialize_variant_inventory() FROM PUBLIC;
GRANT ALL ON FUNCTION public.initialize_variant_inventory() TO service_role;


--
-- TOC entry 4694 (class 0 OID 0)
-- Dependencies: 593
-- Name: FUNCTION is_active_staff(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_active_staff() FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_active_staff() TO service_role;
GRANT ALL ON FUNCTION public.is_active_staff() TO authenticated;


--
-- TOC entry 4695 (class 0 OID 0)
-- Dependencies: 639
-- Name: FUNCTION omnispace_set_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.omnispace_set_updated_at() TO anon;
GRANT ALL ON FUNCTION public.omnispace_set_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.omnispace_set_updated_at() TO service_role;


--
-- TOC entry 4696 (class 0 OID 0)
-- Dependencies: 595
-- Name: FUNCTION owns_customer_record(target_customer_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.owns_customer_record(target_customer_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.owns_customer_record(target_customer_id bigint) TO service_role;
GRANT ALL ON FUNCTION public.owns_customer_record(target_customer_id bigint) TO authenticated;


--
-- TOC entry 4697 (class 0 OID 0)
-- Dependencies: 602
-- Name: FUNCTION prevent_fulfillment_history_changes(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.prevent_fulfillment_history_changes() TO anon;
GRANT ALL ON FUNCTION public.prevent_fulfillment_history_changes() TO authenticated;
GRANT ALL ON FUNCTION public.prevent_fulfillment_history_changes() TO service_role;


--
-- TOC entry 4698 (class 0 OID 0)
-- Dependencies: 600
-- Name: FUNCTION prevent_receipt_history_mutation(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.prevent_receipt_history_mutation() FROM PUBLIC;
GRANT ALL ON FUNCTION public.prevent_receipt_history_mutation() TO service_role;


--
-- TOC entry 4699 (class 0 OID 0)
-- Dependencies: 627
-- Name: FUNCTION process_expired_online_payments(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.process_expired_online_payments(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.process_expired_online_payments(p_limit integer) TO service_role;


--
-- TOC entry 4700 (class 0 OID 0)
-- Dependencies: 631
-- Name: FUNCTION process_order_cancellation(p_cancellation_id bigint, p_processed_by bigint, p_approve boolean, p_refund_method text, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.process_order_cancellation(p_cancellation_id bigint, p_processed_by bigint, p_approve boolean, p_refund_method text, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.process_order_cancellation(p_cancellation_id bigint, p_processed_by bigint, p_approve boolean, p_refund_method text, p_notes text) TO service_role;


--
-- TOC entry 4701 (class 0 OID 0)
-- Dependencies: 618
-- Name: FUNCTION process_return_disposition(p_inspection_id bigint, p_disposition_type text, p_location_id bigint, p_processed_by bigint, p_markdown_percentage numeric, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.process_return_disposition(p_inspection_id bigint, p_disposition_type text, p_location_id bigint, p_processed_by bigint, p_markdown_percentage numeric, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.process_return_disposition(p_inspection_id bigint, p_disposition_type text, p_location_id bigint, p_processed_by bigint, p_markdown_percentage numeric, p_reason text) TO service_role;


--
-- TOC entry 4702 (class 0 OID 0)
-- Dependencies: 615
-- Name: FUNCTION process_return_item_disposition(p_return_item_id bigint, p_condition text, p_restock boolean, p_location_id bigint, p_processed_by bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.process_return_item_disposition(p_return_item_id bigint, p_condition text, p_restock boolean, p_location_id bigint, p_processed_by bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.process_return_item_disposition(p_return_item_id bigint, p_condition text, p_restock boolean, p_location_id bigint, p_processed_by bigint) TO service_role;


--
-- TOC entry 4703 (class 0 OID 0)
-- Dependencies: 614
-- Name: FUNCTION process_return_refund(p_return_id bigint, p_payment_transaction_id bigint, p_amount numeric, p_refund_method text, p_processed_by bigint, p_reference_number text, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.process_return_refund(p_return_id bigint, p_payment_transaction_id bigint, p_amount numeric, p_refund_method text, p_processed_by bigint, p_reference_number text, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.process_return_refund(p_return_id bigint, p_payment_transaction_id bigint, p_amount numeric, p_refund_method text, p_processed_by bigint, p_reference_number text, p_notes text) TO service_role;


--
-- TOC entry 4704 (class 0 OID 0)
-- Dependencies: 601
-- Name: FUNCTION receive_purchase(p_purchase_id bigint, p_location_id bigint, p_staff_id bigint, p_receipt_number text, p_items jsonb, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.receive_purchase(p_purchase_id bigint, p_location_id bigint, p_staff_id bigint, p_receipt_number text, p_items jsonb, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.receive_purchase(p_purchase_id bigint, p_location_id bigint, p_staff_id bigint, p_receipt_number text, p_items jsonb, p_notes text) TO service_role;


--
-- TOC entry 4705 (class 0 OID 0)
-- Dependencies: 616
-- Name: FUNCTION receive_return_item(p_return_item_id bigint, p_location_id bigint, p_receipt_number text, p_return_channel text, p_received_by bigint, p_tracking_number text, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.receive_return_item(p_return_item_id bigint, p_location_id bigint, p_receipt_number text, p_return_channel text, p_received_by bigint, p_tracking_number text, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.receive_return_item(p_return_item_id bigint, p_location_id bigint, p_receipt_number text, p_return_channel text, p_received_by bigint, p_tracking_number text, p_notes text) TO service_role;


--
-- TOC entry 4706 (class 0 OID 0)
-- Dependencies: 629
-- Name: FUNCTION record_offline_payment_collection(p_payment_transaction_id bigint, p_recorded_by bigint, p_reference_number text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_offline_payment_collection(p_payment_transaction_id bigint, p_recorded_by bigint, p_reference_number text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_offline_payment_collection(p_payment_transaction_id bigint, p_recorded_by bigint, p_reference_number text) TO service_role;


--
-- TOC entry 4707 (class 0 OID 0)
-- Dependencies: 617
-- Name: FUNCTION record_return_inspection(p_receipt_item_id bigint, p_grade text, p_responsibility text, p_return_eligibility text, p_findings text, p_inspected_by bigint, p_evidence_urls text[], p_violates_return_conditions boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_return_inspection(p_receipt_item_id bigint, p_grade text, p_responsibility text, p_return_eligibility text, p_findings text, p_inspected_by bigint, p_evidence_urls text[], p_violates_return_conditions boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_return_inspection(p_receipt_item_id bigint, p_grade text, p_responsibility text, p_return_eligibility text, p_findings text, p_inspected_by bigint, p_evidence_urls text[], p_violates_return_conditions boolean) TO service_role;


--
-- TOC entry 4708 (class 0 OID 0)
-- Dependencies: 621
-- Name: FUNCTION record_supplier_return_claim_decision(p_claim_id bigint, p_approved boolean, p_resolution_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_supplier_return_claim_decision(p_claim_id bigint, p_approved boolean, p_resolution_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_supplier_return_claim_decision(p_claim_id bigint, p_approved boolean, p_resolution_notes text) TO service_role;


--
-- TOC entry 4709 (class 0 OID 0)
-- Dependencies: 613
-- Name: FUNCTION reject_return(p_return_id bigint, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reject_return(p_return_id bigint, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reject_return(p_return_id bigint, p_reason text) TO service_role;


--
-- TOC entry 4710 (class 0 OID 0)
-- Dependencies: 624
-- Name: FUNCTION release_online_order_payment(p_payment_transaction_id bigint, p_terminal_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.release_online_order_payment(p_payment_transaction_id bigint, p_terminal_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.release_online_order_payment(p_payment_transaction_id bigint, p_terminal_status text) TO service_role;


--
-- TOC entry 4711 (class 0 OID 0)
-- Dependencies: 630
-- Name: FUNCTION request_order_cancellation(p_sale_id bigint, p_reason text, p_customer_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.request_order_cancellation(p_sale_id bigint, p_reason text, p_customer_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.request_order_cancellation(p_sale_id bigint, p_reason text, p_customer_id bigint) TO service_role;


--
-- TOC entry 4712 (class 0 OID 0)
-- Dependencies: 604
-- Name: FUNCTION reserve_discount_redemption(p_discount_code_id bigint, p_sale_id bigint, p_customer_id bigint, p_expires_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reserve_discount_redemption(p_discount_code_id bigint, p_sale_id bigint, p_customer_id bigint, p_expires_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reserve_discount_redemption(p_discount_code_id bigint, p_sale_id bigint, p_customer_id bigint, p_expires_at timestamp with time zone) TO service_role;


--
-- TOC entry 4713 (class 0 OID 0)
-- Dependencies: 622
-- Name: FUNCTION resolve_supplier_return_claim(p_claim_id bigint, p_resolution_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.resolve_supplier_return_claim(p_claim_id bigint, p_resolution_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.resolve_supplier_return_claim(p_claim_id bigint, p_resolution_notes text) TO service_role;


--
-- TOC entry 4714 (class 0 OID 0)
-- Dependencies: 573
-- Name: FUNCTION rls_auto_enable(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.rls_auto_enable() TO anon;
GRANT ALL ON FUNCTION public.rls_auto_enable() TO authenticated;
GRANT ALL ON FUNCTION public.rls_auto_enable() TO service_role;


--
-- TOC entry 4715 (class 0 OID 0)
-- Dependencies: 637
-- Name: FUNCTION submit_purchase(p_purchase_id bigint, p_staff_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.submit_purchase(p_purchase_id bigint, p_staff_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.submit_purchase(p_purchase_id bigint, p_staff_id bigint) TO service_role;


--
-- TOC entry 4716 (class 0 OID 0)
-- Dependencies: 620
-- Name: FUNCTION submit_supplier_return_claim(p_claim_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.submit_supplier_return_claim(p_claim_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.submit_supplier_return_claim(p_claim_id bigint) TO service_role;


--
-- TOC entry 4717 (class 0 OID 0)
-- Dependencies: 609
-- Name: FUNCTION sync_product_variant_stock(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.sync_product_variant_stock() TO anon;
GRANT ALL ON FUNCTION public.sync_product_variant_stock() TO authenticated;
GRANT ALL ON FUNCTION public.sync_product_variant_stock() TO service_role;


--
-- TOC entry 4718 (class 0 OID 0)
-- Dependencies: 634
-- Name: FUNCTION transfer_inventory_stock(p_variant_id bigint, p_source_location_id bigint, p_destination_location_id bigint, p_quantity integer, p_staff_id bigint, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.transfer_inventory_stock(p_variant_id bigint, p_source_location_id bigint, p_destination_location_id bigint, p_quantity integer, p_staff_id bigint, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.transfer_inventory_stock(p_variant_id bigint, p_source_location_id bigint, p_destination_location_id bigint, p_quantity integer, p_staff_id bigint, p_notes text) TO service_role;


--
-- TOC entry 4719 (class 0 OID 0)
-- Dependencies: 628
-- Name: FUNCTION update_order_fulfillment(p_fulfillment_id bigint, p_action text, p_performed_by bigint, p_tracking_number text, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_order_fulfillment(p_fulfillment_id bigint, p_action text, p_performed_by bigint, p_tracking_number text, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_order_fulfillment(p_fulfillment_id bigint, p_action text, p_performed_by bigint, p_tracking_number text, p_notes text) TO service_role;


--
-- TOC entry 4720 (class 0 OID 0)
-- Dependencies: 597
-- Name: FUNCTION update_product(p_product_id bigint, p_product_fields jsonb, p_audiences text[], p_activity_ids bigint[], p_variants jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_product(p_product_id bigint, p_product_fields jsonb, p_audiences text[], p_activity_ids bigint[], p_variants jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_product(p_product_id bigint, p_product_fields jsonb, p_audiences text[], p_activity_ids bigint[], p_variants jsonb) TO service_role;


--
-- TOC entry 4721 (class 0 OID 0)
-- Dependencies: 636
-- Name: FUNCTION update_purchase(p_purchase_id bigint, p_supplier_id bigint, p_purchase_date date, p_notes text, p_items jsonb, p_staff_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_purchase(p_purchase_id bigint, p_supplier_id bigint, p_purchase_date date, p_notes text, p_items jsonb, p_staff_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_purchase(p_purchase_id bigint, p_supplier_id bigint, p_purchase_date date, p_notes text, p_items jsonb, p_staff_id bigint) TO service_role;


--
-- TOC entry 4722 (class 0 OID 0)
-- Dependencies: 610
-- Name: FUNCTION validate_return_item(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.validate_return_item() TO anon;
GRANT ALL ON FUNCTION public.validate_return_item() TO authenticated;
GRANT ALL ON FUNCTION public.validate_return_item() TO service_role;


--
-- TOC entry 4723 (class 0 OID 0)
-- Dependencies: 387
-- Name: TABLE activities; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.activities TO service_role;
GRANT SELECT ON TABLE public.activities TO authenticated;
GRANT SELECT ON TABLE public.activities TO anon;


--
-- TOC entry 4724 (class 0 OID 0)
-- Dependencies: 386
-- Name: SEQUENCE activities_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.activities_id_seq TO service_role;


--
-- TOC entry 4725 (class 0 OID 0)
-- Dependencies: 388
-- Name: TABLE activity_classification_map; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.activity_classification_map TO service_role;
GRANT SELECT ON TABLE public.activity_classification_map TO authenticated;
GRANT SELECT ON TABLE public.activity_classification_map TO anon;


--
-- TOC entry 4726 (class 0 OID 0)
-- Dependencies: 385
-- Name: TABLE activity_classifications; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.activity_classifications TO service_role;
GRANT SELECT ON TABLE public.activity_classifications TO authenticated;
GRANT SELECT ON TABLE public.activity_classifications TO anon;


--
-- TOC entry 4727 (class 0 OID 0)
-- Dependencies: 384
-- Name: SEQUENCE activity_classifications_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.activity_classifications_id_seq TO service_role;


--
-- TOC entry 4728 (class 0 OID 0)
-- Dependencies: 390
-- Name: TABLE brands; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.brands TO service_role;
GRANT SELECT ON TABLE public.brands TO authenticated;
GRANT SELECT ON TABLE public.brands TO anon;


--
-- TOC entry 4729 (class 0 OID 0)
-- Dependencies: 389
-- Name: SEQUENCE brands_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.brands_id_seq TO service_role;


--
-- TOC entry 4730 (class 0 OID 0)
-- Dependencies: 442
-- Name: TABLE business_settings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.business_settings TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.business_settings TO authenticated;
GRANT ALL ON TABLE public.business_settings TO service_role;


--
-- TOC entry 4731 (class 0 OID 0)
-- Dependencies: 441
-- Name: SEQUENCE business_settings_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.business_settings_id_seq TO service_role;


--
-- TOC entry 4732 (class 0 OID 0)
-- Dependencies: 464
-- Name: TABLE courier_damage_claims; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.courier_damage_claims TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.courier_damage_claims TO authenticated;
GRANT ALL ON TABLE public.courier_damage_claims TO service_role;


--
-- TOC entry 4733 (class 0 OID 0)
-- Dependencies: 463
-- Name: SEQUENCE courier_damage_claims_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.courier_damage_claims_id_seq TO service_role;


--
-- TOC entry 4734 (class 0 OID 0)
-- Dependencies: 406
-- Name: TABLE customers; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.customers TO service_role;
GRANT SELECT ON TABLE public.customers TO authenticated;


--
-- TOC entry 4735 (class 0 OID 0)
-- Dependencies: 405
-- Name: SEQUENCE customers_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.customers_id_seq TO service_role;


--
-- TOC entry 4736 (class 0 OID 0)
-- Dependencies: 383
-- Name: TABLE departments; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.departments TO service_role;
GRANT SELECT ON TABLE public.departments TO authenticated;
GRANT SELECT ON TABLE public.departments TO anon;


--
-- TOC entry 4737 (class 0 OID 0)
-- Dependencies: 382
-- Name: SEQUENCE departments_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.departments_id_seq TO service_role;


--
-- TOC entry 4738 (class 0 OID 0)
-- Dependencies: 437
-- Name: TABLE discount_code_brands; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.discount_code_brands TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.discount_code_brands TO authenticated;
GRANT ALL ON TABLE public.discount_code_brands TO service_role;


--
-- TOC entry 4739 (class 0 OID 0)
-- Dependencies: 438
-- Name: TABLE discount_code_departments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.discount_code_departments TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.discount_code_departments TO authenticated;
GRANT ALL ON TABLE public.discount_code_departments TO service_role;


--
-- TOC entry 4740 (class 0 OID 0)
-- Dependencies: 436
-- Name: TABLE discount_code_products; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.discount_code_products TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.discount_code_products TO authenticated;
GRANT ALL ON TABLE public.discount_code_products TO service_role;


--
-- TOC entry 4741 (class 0 OID 0)
-- Dependencies: 435
-- Name: TABLE discount_codes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.discount_codes TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.discount_codes TO authenticated;
GRANT ALL ON TABLE public.discount_codes TO service_role;


--
-- TOC entry 4742 (class 0 OID 0)
-- Dependencies: 434
-- Name: SEQUENCE discount_codes_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.discount_codes_id_seq TO service_role;


--
-- TOC entry 4743 (class 0 OID 0)
-- Dependencies: 440
-- Name: TABLE discount_redemptions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.discount_redemptions TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.discount_redemptions TO authenticated;
GRANT ALL ON TABLE public.discount_redemptions TO service_role;


--
-- TOC entry 4744 (class 0 OID 0)
-- Dependencies: 439
-- Name: SEQUENCE discount_redemptions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.discount_redemptions_id_seq TO service_role;


--
-- TOC entry 4745 (class 0 OID 0)
-- Dependencies: 425
-- Name: TABLE inventory_cost_layers; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.inventory_cost_layers TO service_role;
GRANT SELECT ON TABLE public.inventory_cost_layers TO authenticated;


--
-- TOC entry 4746 (class 0 OID 0)
-- Dependencies: 424
-- Name: SEQUENCE inventory_cost_layers_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.inventory_cost_layers_id_seq TO service_role;


--
-- TOC entry 4747 (class 0 OID 0)
-- Dependencies: 418
-- Name: TABLE inventory_locations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.inventory_locations TO service_role;
GRANT SELECT ON TABLE public.inventory_locations TO authenticated;


--
-- TOC entry 4748 (class 0 OID 0)
-- Dependencies: 417
-- Name: SEQUENCE inventory_locations_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.inventory_locations_id_seq TO service_role;


--
-- TOC entry 4749 (class 0 OID 0)
-- Dependencies: 404
-- Name: TABLE inventory_movements; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.inventory_movements TO service_role;
GRANT SELECT ON TABLE public.inventory_movements TO authenticated;


--
-- TOC entry 4750 (class 0 OID 0)
-- Dependencies: 403
-- Name: SEQUENCE inventory_movements_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.inventory_movements_id_seq TO service_role;


--
-- TOC entry 4751 (class 0 OID 0)
-- Dependencies: 429
-- Name: TABLE inventory_reservations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.inventory_reservations TO service_role;
GRANT SELECT ON TABLE public.inventory_reservations TO authenticated;


--
-- TOC entry 4752 (class 0 OID 0)
-- Dependencies: 428
-- Name: SEQUENCE inventory_reservations_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.inventory_reservations_id_seq TO service_role;


--
-- TOC entry 4753 (class 0 OID 0)
-- Dependencies: 419
-- Name: TABLE inventory_stock; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.inventory_stock TO service_role;
GRANT SELECT ON TABLE public.inventory_stock TO authenticated;


--
-- TOC entry 4754 (class 0 OID 0)
-- Dependencies: 443
-- Name: SEQUENCE online_order_number_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.online_order_number_seq TO service_role;


--
-- TOC entry 4755 (class 0 OID 0)
-- Dependencies: 470
-- Name: TABLE order_cancellations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.order_cancellations TO service_role;


--
-- TOC entry 4756 (class 0 OID 0)
-- Dependencies: 469
-- Name: SEQUENCE order_cancellations_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.order_cancellations_id_seq TO service_role;


--
-- TOC entry 4757 (class 0 OID 0)
-- Dependencies: 433
-- Name: TABLE order_fulfillment_history; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.order_fulfillment_history TO service_role;
GRANT SELECT ON TABLE public.order_fulfillment_history TO authenticated;


--
-- TOC entry 4758 (class 0 OID 0)
-- Dependencies: 432
-- Name: SEQUENCE order_fulfillment_history_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.order_fulfillment_history_id_seq TO service_role;


--
-- TOC entry 4759 (class 0 OID 0)
-- Dependencies: 431
-- Name: TABLE order_fulfillments; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.order_fulfillments TO service_role;
GRANT SELECT ON TABLE public.order_fulfillments TO authenticated;


--
-- TOC entry 4760 (class 0 OID 0)
-- Dependencies: 430
-- Name: SEQUENCE order_fulfillments_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.order_fulfillments_id_seq TO service_role;


--
-- TOC entry 4761 (class 0 OID 0)
-- Dependencies: 427
-- Name: TABLE payment_transactions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.payment_transactions TO service_role;
GRANT SELECT ON TABLE public.payment_transactions TO authenticated;


--
-- TOC entry 4762 (class 0 OID 0)
-- Dependencies: 426
-- Name: SEQUENCE payment_transactions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.payment_transactions_id_seq TO service_role;


--
-- TOC entry 4763 (class 0 OID 0)
-- Dependencies: 445
-- Name: SEQUENCE pos_receipt_number_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.pos_receipt_number_seq TO service_role;


--
-- TOC entry 4764 (class 0 OID 0)
-- Dependencies: 393
-- Name: TABLE product_activities; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.product_activities TO service_role;
GRANT SELECT ON TABLE public.product_activities TO authenticated;
GRANT SELECT ON TABLE public.product_activities TO anon;


--
-- TOC entry 4765 (class 0 OID 0)
-- Dependencies: 394
-- Name: TABLE product_audiences; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.product_audiences TO service_role;
GRANT SELECT ON TABLE public.product_audiences TO authenticated;
GRANT SELECT ON TABLE public.product_audiences TO anon;


--
-- TOC entry 4766 (class 0 OID 0)
-- Dependencies: 396
-- Name: TABLE product_variants; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.product_variants TO service_role;
GRANT SELECT ON TABLE public.product_variants TO authenticated;
GRANT SELECT ON TABLE public.product_variants TO anon;


--
-- TOC entry 4767 (class 0 OID 0)
-- Dependencies: 395
-- Name: SEQUENCE product_variants_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.product_variants_id_seq TO service_role;


--
-- TOC entry 4768 (class 0 OID 0)
-- Dependencies: 392
-- Name: TABLE products; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.products TO service_role;
GRANT SELECT ON TABLE public.products TO authenticated;
GRANT SELECT ON TABLE public.products TO anon;


--
-- TOC entry 4769 (class 0 OID 0)
-- Dependencies: 391
-- Name: SEQUENCE products_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.products_id_seq TO service_role;


--
-- TOC entry 4770 (class 0 OID 0)
-- Dependencies: 402
-- Name: TABLE purchase_items; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.purchase_items TO service_role;
GRANT SELECT ON TABLE public.purchase_items TO authenticated;


--
-- TOC entry 4771 (class 0 OID 0)
-- Dependencies: 401
-- Name: SEQUENCE purchase_items_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.purchase_items_id_seq TO service_role;


--
-- TOC entry 4772 (class 0 OID 0)
-- Dependencies: 444
-- Name: SEQUENCE purchase_number_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.purchase_number_seq TO service_role;


--
-- TOC entry 4773 (class 0 OID 0)
-- Dependencies: 423
-- Name: TABLE purchase_receipt_items; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.purchase_receipt_items TO service_role;
GRANT SELECT ON TABLE public.purchase_receipt_items TO authenticated;


--
-- TOC entry 4774 (class 0 OID 0)
-- Dependencies: 422
-- Name: SEQUENCE purchase_receipt_items_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.purchase_receipt_items_id_seq TO service_role;


--
-- TOC entry 4775 (class 0 OID 0)
-- Dependencies: 421
-- Name: TABLE purchase_receipts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.purchase_receipts TO service_role;
GRANT SELECT ON TABLE public.purchase_receipts TO authenticated;


--
-- TOC entry 4776 (class 0 OID 0)
-- Dependencies: 420
-- Name: SEQUENCE purchase_receipts_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.purchase_receipts_id_seq TO service_role;


--
-- TOC entry 4777 (class 0 OID 0)
-- Dependencies: 400
-- Name: TABLE purchases; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.purchases TO service_role;
GRANT SELECT ON TABLE public.purchases TO authenticated;


--
-- TOC entry 4778 (class 0 OID 0)
-- Dependencies: 399
-- Name: SEQUENCE purchases_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.purchases_id_seq TO service_role;


--
-- TOC entry 4779 (class 0 OID 0)
-- Dependencies: 449
-- Name: TABLE refund_transactions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.refund_transactions TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.refund_transactions TO authenticated;
GRANT ALL ON TABLE public.refund_transactions TO service_role;


--
-- TOC entry 4780 (class 0 OID 0)
-- Dependencies: 448
-- Name: SEQUENCE refund_transactions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.refund_transactions_id_seq TO service_role;


--
-- TOC entry 4781 (class 0 OID 0)
-- Dependencies: 468
-- Name: TABLE return_condition_inventory_stock; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.return_condition_inventory_stock TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.return_condition_inventory_stock TO authenticated;
GRANT ALL ON TABLE public.return_condition_inventory_stock TO service_role;


--
-- TOC entry 4782 (class 0 OID 0)
-- Dependencies: 467
-- Name: SEQUENCE return_condition_inventory_stock_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.return_condition_inventory_stock_id_seq TO service_role;


--
-- TOC entry 4783 (class 0 OID 0)
-- Dependencies: 466
-- Name: TABLE return_disposition_ledger; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.return_disposition_ledger TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.return_disposition_ledger TO authenticated;
GRANT ALL ON TABLE public.return_disposition_ledger TO service_role;


--
-- TOC entry 4784 (class 0 OID 0)
-- Dependencies: 465
-- Name: SEQUENCE return_disposition_ledger_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.return_disposition_ledger_id_seq TO service_role;


--
-- TOC entry 4785 (class 0 OID 0)
-- Dependencies: 460
-- Name: TABLE return_dispositions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.return_dispositions TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.return_dispositions TO authenticated;
GRANT ALL ON TABLE public.return_dispositions TO service_role;


--
-- TOC entry 4786 (class 0 OID 0)
-- Dependencies: 459
-- Name: SEQUENCE return_dispositions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.return_dispositions_id_seq TO service_role;


--
-- TOC entry 4787 (class 0 OID 0)
-- Dependencies: 458
-- Name: TABLE return_inspections; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.return_inspections TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.return_inspections TO authenticated;
GRANT ALL ON TABLE public.return_inspections TO service_role;


--
-- TOC entry 4788 (class 0 OID 0)
-- Dependencies: 457
-- Name: SEQUENCE return_inspections_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.return_inspections_id_seq TO service_role;


--
-- TOC entry 4789 (class 0 OID 0)
-- Dependencies: 452
-- Name: TABLE return_item_cost_layer_restorations; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.return_item_cost_layer_restorations TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.return_item_cost_layer_restorations TO authenticated;
GRANT ALL ON TABLE public.return_item_cost_layer_restorations TO service_role;


--
-- TOC entry 4790 (class 0 OID 0)
-- Dependencies: 451
-- Name: SEQUENCE return_item_cost_layer_restorations_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.return_item_cost_layer_restorations_id_seq TO service_role;


--
-- TOC entry 4791 (class 0 OID 0)
-- Dependencies: 414
-- Name: TABLE return_items; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.return_items TO service_role;
GRANT SELECT ON TABLE public.return_items TO authenticated;


--
-- TOC entry 4792 (class 0 OID 0)
-- Dependencies: 413
-- Name: SEQUENCE return_items_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.return_items_id_seq TO service_role;


--
-- TOC entry 4793 (class 0 OID 0)
-- Dependencies: 450
-- Name: SEQUENCE return_number_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.return_number_seq TO service_role;


--
-- TOC entry 4794 (class 0 OID 0)
-- Dependencies: 456
-- Name: TABLE return_receipt_items; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.return_receipt_items TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.return_receipt_items TO authenticated;
GRANT ALL ON TABLE public.return_receipt_items TO service_role;


--
-- TOC entry 4795 (class 0 OID 0)
-- Dependencies: 455
-- Name: SEQUENCE return_receipt_items_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.return_receipt_items_id_seq TO service_role;


--
-- TOC entry 4796 (class 0 OID 0)
-- Dependencies: 454
-- Name: TABLE return_receipts; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.return_receipts TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.return_receipts TO authenticated;
GRANT ALL ON TABLE public.return_receipts TO service_role;


--
-- TOC entry 4797 (class 0 OID 0)
-- Dependencies: 453
-- Name: SEQUENCE return_receipts_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.return_receipts_id_seq TO service_role;


--
-- TOC entry 4798 (class 0 OID 0)
-- Dependencies: 412
-- Name: TABLE returns; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.returns TO service_role;
GRANT SELECT ON TABLE public.returns TO authenticated;


--
-- TOC entry 4799 (class 0 OID 0)
-- Dependencies: 411
-- Name: SEQUENCE returns_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.returns_id_seq TO service_role;


--
-- TOC entry 4800 (class 0 OID 0)
-- Dependencies: 447
-- Name: TABLE sale_item_cost_layers; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.sale_item_cost_layers TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.sale_item_cost_layers TO authenticated;
GRANT ALL ON TABLE public.sale_item_cost_layers TO service_role;


--
-- TOC entry 4801 (class 0 OID 0)
-- Dependencies: 446
-- Name: SEQUENCE sale_item_cost_layers_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.sale_item_cost_layers_id_seq TO service_role;


--
-- TOC entry 4802 (class 0 OID 0)
-- Dependencies: 410
-- Name: TABLE sale_items; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.sale_items TO service_role;
GRANT SELECT ON TABLE public.sale_items TO authenticated;


--
-- TOC entry 4803 (class 0 OID 0)
-- Dependencies: 409
-- Name: SEQUENCE sale_items_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.sale_items_id_seq TO service_role;


--
-- TOC entry 4804 (class 0 OID 0)
-- Dependencies: 408
-- Name: TABLE sales; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.sales TO service_role;
GRANT SELECT ON TABLE public.sales TO authenticated;


--
-- TOC entry 4805 (class 0 OID 0)
-- Dependencies: 407
-- Name: SEQUENCE sales_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.sales_id_seq TO service_role;


--
-- TOC entry 4806 (class 0 OID 0)
-- Dependencies: 416
-- Name: TABLE staff; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.staff TO service_role;
GRANT SELECT ON TABLE public.staff TO authenticated;


--
-- TOC entry 4807 (class 0 OID 0)
-- Dependencies: 415
-- Name: SEQUENCE staff_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.staff_id_seq TO service_role;


--
-- TOC entry 4808 (class 0 OID 0)
-- Dependencies: 462
-- Name: TABLE supplier_return_claims; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.supplier_return_claims TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.supplier_return_claims TO authenticated;
GRANT ALL ON TABLE public.supplier_return_claims TO service_role;


--
-- TOC entry 4809 (class 0 OID 0)
-- Dependencies: 461
-- Name: SEQUENCE supplier_return_claims_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.supplier_return_claims_id_seq TO service_role;


--
-- TOC entry 4810 (class 0 OID 0)
-- Dependencies: 398
-- Name: TABLE suppliers; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.suppliers TO service_role;
GRANT SELECT ON TABLE public.suppliers TO authenticated;


--
-- TOC entry 4811 (class 0 OID 0)
-- Dependencies: 397
-- Name: SEQUENCE suppliers_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.suppliers_id_seq TO service_role;


--
-- TOC entry 2710 (class 826 OID 16490)
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- TOC entry 2711 (class 826 OID 16491)
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- TOC entry 2709 (class 826 OID 16489)
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- TOC entry 2713 (class 826 OID 16493)
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- TOC entry 2708 (class 826 OID 16488)
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- TOC entry 2712 (class 826 OID 16492)
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO service_role;


-- Completed on 2026-12-13 18:08:03

--
-- PostgreSQL database dump complete
--

\unrestrict QqkSqRC6v7vaJeUTOCfMveP4OsSjlg5pAWpskzVDcKeudbAkQwA5IazQAErBUIz

