BEGIN;

-- The original layer schema required one non-null receipt item per layer,
-- which prevented destination layers and refund-restoration layers from
-- referencing their source. Keep purchase provenance where present while
-- allowing derived FIFO layers to point at an original layer instead.
ALTER TABLE public.inventory_cost_layers
    ADD COLUMN IF NOT EXISTS source_cost_layer_id bigint
        REFERENCES public.inventory_cost_layers(id) ON DELETE RESTRICT;
ALTER TABLE public.inventory_cost_layers
    ALTER COLUMN receipt_item_id DROP NOT NULL;
ALTER TABLE public.inventory_cost_layers
    DROP CONSTRAINT IF EXISTS inventory_cost_layers_receipt_item_id_key;
CREATE INDEX IF NOT EXISTS inventory_cost_layers_receipt_item_idx
    ON public.inventory_cost_layers(receipt_item_id)
    WHERE receipt_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS inventory_cost_layers_source_idx
    ON public.inventory_cost_layers(source_cost_layer_id)
    WHERE source_cost_layer_id IS NOT NULL;

-- Inventory quantity may include opening stock without a cost history. Move
-- every available FIFO cost layer alongside a stock transfer; unmatched units
-- remain untracked and are reported as such at sale time.
CREATE OR REPLACE FUNCTION public.transfer_inventory_stock(
    p_variant_id bigint,
    p_source_location_id bigint,
    p_destination_location_id bigint,
    p_quantity integer,
    p_staff_id bigint,
    p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    v_result jsonb;
    v_layer record;
    v_remaining integer;
    v_take integer;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.staff s
        WHERE s.id = p_staff_id
          AND s.is_active
          AND s.access_status = 'active'
          AND s.provisioning_status = 'active'
          AND s.role IN ('Admin', 'Manager', 'Inventory Staff')
    ) THEN
        RAISE EXCEPTION 'Performing staff must be active and authorized.';
    END IF;

    PERFORM pg_catalog.set_config('progear.actor_staff_id', p_staff_id::text, true);
    v_result := public.transfer_inventory_stock(
        p_variant_id, p_source_location_id, p_destination_location_id,
        p_quantity, p_notes
    );

    v_remaining := p_quantity;
    FOR v_layer IN
        SELECT id, receipt_item_id, unit_cost, received_at, quantity_remaining
        FROM public.inventory_cost_layers
        WHERE variant_id = p_variant_id
          AND location_id = p_source_location_id
          AND quantity_remaining > 0
        ORDER BY received_at, id
        FOR UPDATE
    LOOP
        EXIT WHEN v_remaining <= 0;
        v_take := LEAST(v_remaining, v_layer.quantity_remaining);

        UPDATE public.inventory_cost_layers
        SET quantity_remaining = quantity_remaining - v_take
        WHERE id = v_layer.id;

        INSERT INTO public.inventory_cost_layers(
            receipt_item_id, variant_id, location_id,
            quantity_received, quantity_remaining, unit_cost,
            received_at, source_cost_layer_id
        ) VALUES (
            v_layer.receipt_item_id, p_variant_id, p_destination_location_id,
            v_take, v_take, v_layer.unit_cost,
            v_layer.received_at, v_layer.id
        );
        v_remaining := v_remaining - v_take;
    END LOOP;

    RETURN v_result || jsonb_build_object(
        'cost_tracked_quantity', p_quantity - v_remaining,
        'cost_untracked_quantity', v_remaining
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.transfer_inventory_stock(bigint, bigint, bigint, integer, bigint, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_inventory_stock(bigint, bigint, bigint, integer, bigint, text)
    TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
