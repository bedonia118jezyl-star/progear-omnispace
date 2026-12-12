-- 019: Purchase Order Workflows

-- 1. Generate unique purchase numbers.
CREATE SEQUENCE IF NOT EXISTS public.purchase_number_seq;

-- 2. Create a draft purchase order with its items.
CREATE OR REPLACE FUNCTION public.create_purchase(
    p_supplier_id bigint,
    p_purchase_date date,
    p_notes text,
    p_items jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_purchase_id bigint;
    v_item jsonb;
BEGIN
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
        notes
    )
    VALUES (
        p_supplier_id,
        'PO-' || to_char(CURRENT_DATE, 'YYYYMMDD') || '-' ||
            lpad(nextval('public.purchase_number_seq')::text, 6, '0'),
        COALESCE(p_purchase_date, CURRENT_DATE),
        'Draft',
        p_notes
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


-- 3. Update draft purchase orders.
CREATE OR REPLACE FUNCTION public.update_purchase(
    p_purchase_id bigint,
    p_supplier_id bigint,
    p_purchase_date date,
    p_notes text,
    p_items jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_purchase public.purchases%ROWTYPE;
    v_item jsonb;
BEGIN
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
        notes = p_notes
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


-- 4. Submit a draft purchase order.
CREATE OR REPLACE FUNCTION public.submit_purchase(
    p_purchase_id bigint
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_purchase public.purchases%ROWTYPE;
BEGIN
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
    SET status = 'Ordered'
    WHERE id = p_purchase_id;

    RETURN p_purchase_id;
END;
$$;


-- 5. Cancel a draft or ordered purchase with no received stock.
CREATE OR REPLACE FUNCTION public.cancel_purchase(
    p_purchase_id bigint
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_purchase public.purchases%ROWTYPE;
BEGIN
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
    SET status = 'Cancelled'
    WHERE id = p_purchase_id;

    RETURN p_purchase_id;
END;
$$;


-- 6. Restrict execution to the backend service role.
REVOKE ALL ON FUNCTION public.create_purchase(bigint, date, text, jsonb)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.update_purchase(bigint, bigint, date, text, jsonb)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.submit_purchase(bigint)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.cancel_purchase(bigint)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_purchase(bigint, date, text, jsonb)
TO service_role;

GRANT EXECUTE ON FUNCTION public.update_purchase(bigint, bigint, date, text, jsonb)
TO service_role;

GRANT EXECUTE ON FUNCTION public.submit_purchase(bigint)
TO service_role;

GRANT EXECUTE ON FUNCTION public.cancel_purchase(bigint)
TO service_role;

GRANT USAGE, SELECT
ON SEQUENCE public.purchase_number_seq
TO service_role;