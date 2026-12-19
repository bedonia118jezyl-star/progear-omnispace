BEGIN;

-- A paid-order cancellation previously decremented inventory_stock and then
-- compared the already-decremented value with the original reservation. That
-- rejected valid releases. Compare affected stock rows with reservation groups.
DO $migration$
DECLARE
    v_signature constant regprocedure :=
        'public.process_order_cancellation(bigint,bigint,boolean,text,text)'::regprocedure;
    v_definition text := pg_catalog.pg_get_functiondef(v_signature);
    v_start integer;
    v_end integer;
    v_old_declaration constant text := '    v_refund_count integer := 0;';
    v_new_declaration constant text := E'    v_refund_count integer := 0;\n    v_release_count integer := 0;\n    v_updated_count integer := 0;';
    v_release_block constant text := $replacement$
    -- Release reserved quantities and verify each grouped stock update.
    SELECT count(*) INTO v_release_count
    FROM (
        SELECT location_id, variant_id
        FROM public.inventory_reservations
        WHERE sale_id = v_sale.id AND status = 'Active'
        GROUP BY location_id, variant_id
    ) AS groups_to_release;

    UPDATE public.inventory_stock AS stock
    SET quantity_reserved = stock.quantity_reserved - released.quantity,
        updated_at = now()
    FROM (
        SELECT location_id, variant_id, SUM(quantity)::integer AS quantity
        FROM public.inventory_reservations
        WHERE sale_id = v_sale.id AND status = 'Active'
        GROUP BY location_id, variant_id
    ) AS released
    WHERE stock.location_id = released.location_id
      AND stock.variant_id = released.variant_id
      AND stock.quantity_reserved >= released.quantity;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;
    IF v_updated_count <> v_release_count THEN
        RAISE EXCEPTION 'Unable to release reserved inventory.';
    END IF;

$replacement$;
BEGIN
    IF pg_catalog.strpos(v_definition, v_old_declaration) = 0 THEN
        RAISE EXCEPTION 'Cancellation refund function declaration differs from the reviewed source.';
    END IF;
    v_definition := pg_catalog.replace(v_definition, v_old_declaration, v_new_declaration);
    v_start := pg_catalog.strpos(v_definition, '    -- Release reserved quantities.');
    v_end := pg_catalog.strpos(v_definition, '    -- Release reserved discounts.');
    IF v_start = 0 OR v_end <= v_start THEN
        RAISE EXCEPTION 'Cancellation inventory-release block differs from the reviewed source.';
    END IF;
    v_definition := pg_catalog.substr(v_definition, 1, v_start - 1)
        || v_release_block
        || pg_catalog.substr(v_definition, v_end);
    EXECUTE v_definition;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
