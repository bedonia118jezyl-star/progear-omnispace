-- Revoke persisted GoTrue refresh sessions whenever staff access is revoked
-- or the authorization identity/role changes. Existing access JWTs remain
-- stateless, so backend and RLS checks still enforce access_revoked_before.
BEGIN;

CREATE OR REPLACE FUNCTION public.revoke_staff_refresh_sessions_on_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
    v_user_ids uuid[];
BEGIN
    IF OLD.auth_user_id IS DISTINCT FROM NEW.auth_user_id THEN
        v_user_ids := ARRAY_REMOVE(ARRAY[OLD.auth_user_id, NEW.auth_user_id], NULL);
    ELSIF OLD.auth_user_id IS NOT NULL AND (
        OLD.role IS DISTINCT FROM NEW.role
        OR NEW.is_active IS DISTINCT FROM OLD.is_active AND NEW.is_active = false
        OR NEW.access_status IS DISTINCT FROM OLD.access_status AND NEW.access_status = 'suspended'
        OR NEW.provisioning_status IS DISTINCT FROM OLD.provisioning_status
            AND NEW.provisioning_status IN ('cancelled', 'revoked')
        OR NEW.employment_end_date IS DISTINCT FROM OLD.employment_end_date
            AND NEW.employment_end_date IS NOT NULL
        OR NEW.access_revoked_before IS DISTINCT FROM OLD.access_revoked_before
            AND NEW.access_revoked_before IS NOT NULL
    ) THEN
        v_user_ids := ARRAY[OLD.auth_user_id];
    END IF;

    IF COALESCE(cardinality(v_user_ids), 0) > 0 THEN
        DELETE FROM auth.sessions WHERE user_id = ANY(v_user_ids);
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_staff_refresh_sessions_on_change()
FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS revoke_staff_refresh_sessions_after_change ON public.staff;
CREATE TRIGGER revoke_staff_refresh_sessions_after_change
AFTER UPDATE OF auth_user_id, role, is_active, access_status, provisioning_status,
    employment_end_date, access_revoked_before
ON public.staff
FOR EACH ROW
EXECUTE FUNCTION public.revoke_staff_refresh_sessions_on_change();

COMMIT;
