BEGIN;

-- Preserve who performed stock changes and created each purchase order.
ALTER TABLE public.inventory_movements
    ADD COLUMN IF NOT EXISTS performed_by bigint
        REFERENCES public.staff(id) ON DELETE SET NULL;

ALTER TABLE public.purchases
    ADD COLUMN IF NOT EXISTS created_by bigint
        REFERENCES public.staff(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.inventory_movements.performed_by IS
    'Staff member who performed this inventory movement. Historical attribution is retained if the staff record is later deactivated.';
COMMENT ON COLUMN public.purchases.created_by IS
    'Staff member who created the purchase order. Historical attribution is retained if the staff record is later deactivated.';

CREATE OR REPLACE FUNCTION public.set_inventory_movement_actor()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
DECLARE
    v_staff_id bigint;
BEGIN
    v_staff_id := NULLIF(current_setting('progear.actor_staff_id', true), '')::bigint;
    IF v_staff_id IS NOT NULL THEN
        NEW.performed_by := v_staff_id;
    END IF;
    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_inventory_movement_actor()
    FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS set_inventory_movement_actor
    ON public.inventory_movements;
CREATE TRIGGER set_inventory_movement_actor
    BEFORE INSERT ON public.inventory_movements
    FOR EACH ROW EXECUTE FUNCTION public.set_inventory_movement_actor();

-- These overloads match the backend RPC payloads. The original procedures are
-- retained for migration-history compatibility and remain service_role-only.
CREATE OR REPLACE FUNCTION public.adjust_inventory_stock(
    p_variant_id bigint,
    p_location_id bigint,
    p_quantity_change integer,
    p_staff_id bigint,
    p_movement_type text DEFAULT 'Adjustment',
    p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    v_result jsonb;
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
    v_result := public.adjust_inventory_stock(
        p_variant_id, p_location_id, p_quantity_change, p_movement_type, p_notes
    );
    RETURN v_result;
END;
$function$;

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
    RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_purchase(
    p_supplier_id bigint,
    p_purchase_date date,
    p_notes text,
    p_items jsonb,
    p_staff_id bigint
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    v_purchase_id bigint;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.staff s
        WHERE s.id = p_staff_id
          AND s.is_active
          AND s.access_status = 'active'
          AND s.provisioning_status = 'active'
          AND s.role IN ('Admin', 'Manager')
    ) THEN
        RAISE EXCEPTION 'Purchasing staff must be active and authorized.';
    END IF;

    v_purchase_id := public.create_purchase(
        p_supplier_id, p_purchase_date, p_notes, p_items
    );
    UPDATE public.purchases SET created_by = p_staff_id
    WHERE id = v_purchase_id;
    RETURN v_purchase_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_purchase(
    p_purchase_id bigint,
    p_supplier_id bigint,
    p_purchase_date date,
    p_notes text,
    p_items jsonb,
    p_staff_id bigint
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.staff s
        WHERE s.id = p_staff_id
          AND s.is_active
          AND s.access_status = 'active'
          AND s.provisioning_status = 'active'
          AND s.role IN ('Admin', 'Manager')
    ) THEN
        RAISE EXCEPTION 'Purchasing staff must be active and authorized.';
    END IF;

    RETURN public.update_purchase(
        p_purchase_id, p_supplier_id, p_purchase_date, p_notes, p_items
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.submit_purchase(
    p_purchase_id bigint,
    p_staff_id bigint
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.staff s
        WHERE s.id = p_staff_id
          AND s.is_active
          AND s.access_status = 'active'
          AND s.provisioning_status = 'active'
          AND s.role IN ('Admin', 'Manager')
    ) THEN
        RAISE EXCEPTION 'Purchasing staff must be active and authorized.';
    END IF;
    RETURN public.submit_purchase(p_purchase_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_purchase(
    p_purchase_id bigint,
    p_staff_id bigint
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.staff s
        WHERE s.id = p_staff_id
          AND s.is_active
          AND s.access_status = 'active'
          AND s.provisioning_status = 'active'
          AND s.role IN ('Admin', 'Manager')
    ) THEN
        RAISE EXCEPTION 'Purchasing staff must be active and authorized.';
    END IF;
    RETURN public.cancel_purchase(p_purchase_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.adjust_inventory_stock(bigint, bigint, integer, bigint, text, text)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.transfer_inventory_stock(bigint, bigint, bigint, integer, bigint, text)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_purchase(bigint, date, text, jsonb, bigint)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_purchase(bigint, bigint, date, text, jsonb, bigint)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_purchase(bigint, bigint)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_purchase(bigint, bigint)
    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.adjust_inventory_stock(bigint, bigint, integer, bigint, text, text)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.transfer_inventory_stock(bigint, bigint, bigint, integer, bigint, text)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.create_purchase(bigint, date, text, jsonb, bigint)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.update_purchase(bigint, bigint, date, text, jsonb, bigint)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.submit_purchase(bigint, bigint)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_purchase(bigint, bigint)
    TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
