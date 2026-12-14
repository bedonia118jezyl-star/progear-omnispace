-- =====================================================
-- MIGRATION 020: POS TRANSACTIONS
-- SECTION 1: POS RECEIPT NUMBER GENERATION
-- =====================================================

CREATE SEQUENCE public.pos_receipt_number_seq
    START WITH 1
    INCREMENT BY 1
    NO CYCLE;

CREATE OR REPLACE FUNCTION public.generate_pos_receipt_number()
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = ''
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

REVOKE ALL ON FUNCTION public.generate_pos_receipt_number()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.generate_pos_receipt_number()
TO service_role;

GRANT USAGE, SELECT ON SEQUENCE public.pos_receipt_number_seq
TO service_role;


-- =====================================================
-- SECTION 2: ATOMIC POS TRANSACTION
-- =====================================================

CREATE OR REPLACE FUNCTION public.create_pos_sale(
    p_staff_id bigint,
    p_location_id bigint,
    p_items jsonb,
    p_payment_method text,
    p_amount_tendered numeric DEFAULT NULL,
    p_customer_id bigint DEFAULT NULL,
    p_reference_number text DEFAULT NULL,
    p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    v_settings public.business_settings%ROWTYPE;
    v_staff public.staff%ROWTYPE;
    v_location public.inventory_locations%ROWTYPE;
    v_sale_id bigint;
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

    -- POS product prices are tax-exclusive. Add tax to calculate the amount payable.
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
        'Physical Store',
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
        subtotal,
        discount_amount
    )
    SELECT
        v_sale_id,
        requested.variant_id,
        requested.quantity,
        pv.price,
        ROUND(pv.price * requested.quantity, 2),
        0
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
            notes
        )
        VALUES (
            v_item.variant_id,
            p_location_id,
            'Sale',
            -v_item.quantity,
            'Sale',
            v_sale_id,
            'POS sale ' || v_receipt_number
        );

        -- 13. Consume FIFO cost layers, oldest first.
        v_remaining := v_item.quantity;

        FOR v_layer IN
            SELECT id, quantity_remaining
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

            UPDATE public.inventory_cost_layers
            SET quantity_remaining = quantity_remaining - v_take
            WHERE id = v_layer.id;

            v_remaining := v_remaining - v_take;
        END LOOP;

        IF v_remaining > 0 THEN
            RAISE EXCEPTION 'FIFO cost-layer consumption failed.';
        END IF;
    END LOOP;

    -- 14. Record successful payment.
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
$function$;


-- SECTION 3: FUNCTION PERMISSIONS

REVOKE ALL ON FUNCTION public.create_pos_sale(
    bigint, bigint, jsonb, text, numeric, bigint, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_pos_sale(
    bigint, bigint, jsonb, text, numeric, bigint, text, text
) TO service_role;
