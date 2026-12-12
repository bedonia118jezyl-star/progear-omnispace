-- 018: Inventory Adjustments and Transfers

-- 1. Allow Transfer movement type.
ALTER TABLE public.inventory_movements
DROP CONSTRAINT inventory_movements_movement_type_check;

ALTER TABLE public.inventory_movements
ADD CONSTRAINT inventory_movements_movement_type_check
CHECK (
    movement_type = ANY (
        ARRAY[
            'Purchase',
            'Sale',
            'Customer Return',
            'Supplier Return',
            'Adjustment',
            'Damage',
            'Transfer'
        ]::text[]
    )
);


-- 2. Atomic stock adjustment.
CREATE OR REPLACE FUNCTION public.adjust_inventory_stock(
    p_variant_id bigint,
    p_location_id bigint,
    p_quantity_change integer,
    p_movement_type text DEFAULT 'Adjustment',
    p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_stock public.inventory_stock%ROWTYPE;
BEGIN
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
        notes
    )
    VALUES (
        p_variant_id,
        p_location_id,
        p_movement_type,
        p_quantity_change,
        'Adjustment',
        p_notes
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


-- 3. Atomic stock transfer.
CREATE OR REPLACE FUNCTION public.transfer_inventory_stock(
    p_variant_id bigint,
    p_source_location_id bigint,
    p_destination_location_id bigint,
    p_quantity integer,
    p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_source public.inventory_stock%ROWTYPE;
    v_destination public.inventory_stock%ROWTYPE;
    v_source_movement_id bigint;
BEGIN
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
    IF p_source_location_id = p_destination_location_id THEN
        RAISE EXCEPTION 'Source and destination must be different.';
    END IF;

    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'Transfer quantity must be positive.';
    END IF;

    -- Lock both records in consistent order.
    PERFORM 1
    FROM public.inventory_stock
    WHERE variant_id = p_variant_id
      AND location_id IN (
          p_source_location_id,
          p_destination_location_id
      )
    ORDER BY location_id
    FOR UPDATE;

    SELECT *
    INTO v_source
    FROM public.inventory_stock
    WHERE variant_id = p_variant_id
      AND location_id = p_source_location_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Source inventory record not found.';
    END IF;

    SELECT *
    INTO v_destination
    FROM public.inventory_stock
    WHERE variant_id = p_variant_id
      AND location_id = p_destination_location_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Destination inventory record not found.';
    END IF;

    IF v_source.quantity_on_hand - v_source.quantity_reserved
       < p_quantity THEN
        RAISE EXCEPTION 'Insufficient available stock for transfer.';
    END IF;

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

    INSERT INTO public.inventory_movements (
        variant_id,
        location_id,
        movement_type,
        quantity_change,
        reference_type,
        notes
    )
    VALUES (
        p_variant_id,
        p_source_location_id,
        'Transfer',
        -p_quantity,
        'Transfer',
        p_notes
    )
    RETURNING id INTO v_source_movement_id;

    UPDATE public.inventory_movements
    SET reference_id = v_source_movement_id
    WHERE id = v_source_movement_id;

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
        p_variant_id,
        p_destination_location_id,
        'Transfer',
        p_quantity,
        'Transfer',
        v_source_movement_id,
        p_notes
    );

    RETURN jsonb_build_object(
        'message', 'Stock transferred successfully.',
        'variant_id', p_variant_id,
        'source_location_id', p_source_location_id,
        'destination_location_id', p_destination_location_id,
        'quantity', p_quantity,
        'transfer_reference', v_source_movement_id
    );
END;
$$;


-- 4. Restrict execution to the backend service role.
REVOKE ALL ON FUNCTION public.adjust_inventory_stock(
    bigint, bigint, integer, text, text
) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.transfer_inventory_stock(
    bigint, bigint, bigint, integer, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.adjust_inventory_stock(
    bigint, bigint, integer, text, text
) TO service_role;

GRANT EXECUTE ON FUNCTION public.transfer_inventory_stock(
    bigint, bigint, bigint, integer, text
) TO service_role;