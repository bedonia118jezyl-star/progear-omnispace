BEGIN;

-- POS first records a Sale movement and then consumes inventory_cost_layers.
-- Bind the current transaction to that sale so the following layer updates can
-- be attributed to the correct sale_item without racing across concurrent POS
-- requests (each PostgREST RPC runs in its own transaction).
CREATE OR REPLACE FUNCTION public.capture_pos_sale_cost_context()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
    IF NEW.movement_type = 'Sale'
       AND NEW.reference_type = 'Sale'
       AND NEW.reference_id IS NOT NULL THEN
        PERFORM pg_catalog.set_config(
            'progear.current_pos_sale_id', NEW.reference_id::text, true
        );
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_pos_fifo_cost_allocation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_sale_id bigint;
    v_sale_item_id bigint;
    v_quantity integer;
BEGIN
    IF NEW.quantity_remaining >= OLD.quantity_remaining THEN
        RETURN NEW;
    END IF;

    v_sale_id := NULLIF(
        pg_catalog.current_setting('progear.current_pos_sale_id', true), ''
    )::bigint;
    IF v_sale_id IS NULL THEN
        RETURN NEW;
    END IF;

    v_quantity := OLD.quantity_remaining - NEW.quantity_remaining;
    SELECT si.id INTO v_sale_item_id
    FROM public.sale_items si
    JOIN public.sales s ON s.id = si.sale_id
    WHERE si.sale_id = v_sale_id
      AND si.variant_id = NEW.variant_id
      AND s.status = 'Completed'
    ORDER BY si.id
    LIMIT 1;

    IF v_sale_item_id IS NULL THEN
        RAISE EXCEPTION 'POS FIFO depletion has no matching completed sale line.';
    END IF;

    INSERT INTO public.sale_item_cost_layers(
        sale_item_id, cost_layer_id, quantity, unit_cost
    ) VALUES (
        v_sale_item_id, NEW.id, v_quantity, NEW.unit_cost
    );
    RETURN NEW;
END;
$function$;

ALTER FUNCTION public.record_pos_fifo_cost_allocation() OWNER TO postgres;

REVOKE ALL ON FUNCTION public.capture_pos_sale_cost_context()
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_pos_fifo_cost_allocation()
    FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS capture_pos_sale_cost_context ON public.inventory_movements;
CREATE TRIGGER capture_pos_sale_cost_context
    AFTER INSERT ON public.inventory_movements
    FOR EACH ROW EXECUTE FUNCTION public.capture_pos_sale_cost_context();

DROP TRIGGER IF EXISTS record_pos_fifo_cost_allocation ON public.inventory_cost_layers;
CREATE TRIGGER record_pos_fifo_cost_allocation
    AFTER UPDATE OF quantity_remaining ON public.inventory_cost_layers
    FOR EACH ROW EXECUTE FUNCTION public.record_pos_fifo_cost_allocation();

COMMENT ON FUNCTION public.capture_pos_sale_cost_context() IS
    'Trigger-only transaction-local link from a POS Sale inventory movement to subsequent FIFO layer depletion.';
COMMENT ON FUNCTION public.record_pos_fifo_cost_allocation() IS
    'Trigger-only immutable sale-line allocation of POS FIFO layer depletion for COGS and return restoration.';

NOTIFY pgrst, 'reload schema';
COMMIT;
