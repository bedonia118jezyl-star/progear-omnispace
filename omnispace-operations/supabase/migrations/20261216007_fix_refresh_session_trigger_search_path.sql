-- Keep the trigger-only session revoker on the strict fixed search path
-- accepted by the SECURITY DEFINER routine review.
BEGIN;

CREATE OR REPLACE FUNCTION public.revoke_staff_refresh_sessions_on_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    v_user_ids uuid[];
BEGIN
    IF OLD.auth_user_id IS DISTINCT FROM NEW.auth_user_id THEN
        v_user_ids := pg_catalog.array_remove(ARRAY[OLD.auth_user_id, NEW.auth_user_id], NULL);
    ELSIF OLD.auth_user_id IS NOT NULL AND (
        OLD.role IS DISTINCT FROM NEW.role
        OR (NEW.is_active IS DISTINCT FROM OLD.is_active AND NEW.is_active = false)
        OR (NEW.access_status IS DISTINCT FROM OLD.access_status AND NEW.access_status = 'suspended')
        OR (NEW.provisioning_status IS DISTINCT FROM OLD.provisioning_status
            AND NEW.provisioning_status IN ('cancelled', 'revoked'))
        OR (NEW.employment_end_date IS DISTINCT FROM OLD.employment_end_date
            AND NEW.employment_end_date IS NOT NULL)
        OR (NEW.access_revoked_before IS DISTINCT FROM OLD.access_revoked_before
            AND NEW.access_revoked_before IS NOT NULL)
    ) THEN
        v_user_ids := ARRAY[OLD.auth_user_id];
    END IF;

    IF v_user_ids IS NOT NULL AND pg_catalog.cardinality(v_user_ids) > 0 THEN
        DELETE FROM auth.sessions WHERE user_id = ANY(v_user_ids);
    END IF;

    RETURN NEW;
END;
$$;

COMMIT;
