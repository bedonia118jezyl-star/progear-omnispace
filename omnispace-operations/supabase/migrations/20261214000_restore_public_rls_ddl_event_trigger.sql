-- Reconstruct permanent RLS and stock-integrity behavior present in the Dec 14
-- production export and confirmed in the live production database.
-- This is ordered before 20261214001 because 20261214008 revokes EXECUTE on
-- both helpers and fails on a clean database when either one is absent.
BEGIN;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
RETURNS event_trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    cmd record;
    tbl name;
BEGIN
    FOR cmd IN
        SELECT *
        FROM pg_event_trigger_ddl_commands()
        WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
          AND object_type IN ('table', 'partitioned table')
    LOOP
        IF cmd.schema_name IS NOT NULL
           AND cmd.schema_name IN ('public')
           AND cmd.schema_name NOT IN ('pg_catalog', 'information_schema')
           AND cmd.schema_name NOT LIKE 'pg_toast%'
           AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
            BEGIN
                SELECT c.relname
                INTO tbl
                FROM pg_catalog.pg_class AS c
                WHERE c.oid = cmd.objid;

                EXECUTE format(
                    'ALTER TABLE IF EXISTS %I.%I ENABLE ROW LEVEL SECURITY',
                    cmd.schema_name,
                    tbl
                );
                RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
            EXCEPTION WHEN OTHERS THEN
                RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
            END;
        ELSE
            RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)',
                cmd.object_identity,
                cmd.schema_name;
        END IF;
    END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.rls_auto_enable()
FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.rls_auto_enable()
TO service_role;

DO $migration$
DECLARE
    existing_trigger record;
BEGIN
    SELECT evtname, evtevent, evtenabled, evtfoid, evttags
    INTO existing_trigger
    FROM pg_catalog.pg_event_trigger
    WHERE evtname = 'ensure_rls';

    IF FOUND THEN
        IF existing_trigger.evtevent <> 'ddl_command_end'
           OR existing_trigger.evtenabled <> 'O'
           OR existing_trigger.evtfoid <> 'public.rls_auto_enable()'::regprocedure
           OR existing_trigger.evttags IS DISTINCT FROM ARRAY['CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO']::text[] THEN
            RAISE EXCEPTION 'Existing ensure_rls event trigger differs from the approved ProGear RLS guard.';
        END IF;
    ELSE
        EXECUTE $ddl$
            CREATE EVENT TRIGGER ensure_rls
            ON ddl_command_end
            WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
            EXECUTE FUNCTION public.rls_auto_enable()
        $ddl$;
    END IF;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.sync_product_variant_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_variant_id bigint;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_variant_id := OLD.variant_id;
    ELSIF TG_OP = 'UPDATE'
          AND OLD.variant_id IS DISTINCT FROM NEW.variant_id THEN
        UPDATE public.product_variants
        SET stock_quantity = COALESCE(
            (SELECT SUM(quantity_on_hand)
             FROM public.inventory_stock
             WHERE variant_id = OLD.variant_id),
            0
        )
        WHERE id = OLD.variant_id;

        v_variant_id := NEW.variant_id;
    ELSE
        v_variant_id := NEW.variant_id;
    END IF;

    UPDATE public.product_variants
    SET stock_quantity = COALESCE(
        (SELECT SUM(quantity_on_hand)
         FROM public.inventory_stock
         WHERE variant_id = v_variant_id),
        0
    )
    WHERE id = v_variant_id;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_product_variant_stock()
FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.sync_product_variant_stock()
TO service_role;

DROP TRIGGER IF EXISTS sync_product_variant_stock_trigger
ON public.inventory_stock;
CREATE TRIGGER sync_product_variant_stock_trigger
AFTER INSERT OR UPDATE OR DELETE ON public.inventory_stock
FOR EACH ROW
EXECUTE FUNCTION public.sync_product_variant_stock();

COMMIT;
