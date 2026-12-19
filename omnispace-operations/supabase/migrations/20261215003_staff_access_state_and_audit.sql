BEGIN;

-- Keep employment (is_active and employment dates) separate from account
-- provisioning and access. Existing staff accounts remain provisioned and
-- accessible unless an administrator explicitly suspends them.
ALTER TABLE public.staff
    ADD COLUMN IF NOT EXISTS provisioning_status text NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS access_status text NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS access_revoked_before timestamptz;

ALTER TABLE public.staff
    DROP CONSTRAINT IF EXISTS staff_provisioning_status_check,
    DROP CONSTRAINT IF EXISTS staff_access_status_check;

ALTER TABLE public.staff
    ADD CONSTRAINT staff_provisioning_status_check
        CHECK (provisioning_status IN ('invited', 'active', 'cancelled')),
    ADD CONSTRAINT staff_access_status_check
        CHECK (access_status IN ('active', 'suspended'));

COMMENT ON COLUMN public.staff.provisioning_status IS
    'Account onboarding state: invited until the invited user establishes a password and completes first sign-in; active thereafter; cancelled invitations are retained.';
COMMENT ON COLUMN public.staff.access_status IS
    'Independent access control state. Suspended blocks staff authorization without changing employment history.';
COMMENT ON COLUMN public.staff.access_revoked_before IS
    'Tokens issued before this instant remain invalid after account restoration; checked by backend and RLS.';

CREATE TABLE IF NOT EXISTS public.staff_account_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_staff_id bigint REFERENCES public.staff(id) ON DELETE SET NULL,
    target_staff_id bigint REFERENCES public.staff(id) ON DELETE SET NULL,
    event_type text NOT NULL CHECK (event_type IN (
        'invited', 'invitation_resent', 'invitation_cancelled',
        'invitation_accepted', 'staff_updated', 'employment_ended',
        'employment_reactivated', 'access_suspended', 'access_restored',
        'password_recovery_requested'
    )),
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS staff_account_events_target_created_idx
    ON public.staff_account_events (target_staff_id, created_at DESC);

ALTER TABLE public.staff_account_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.staff_account_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.staff_account_events TO authenticated;
GRANT ALL ON TABLE public.staff_account_events TO service_role;

DROP POLICY IF EXISTS "Active Admins can view staff account events"
    ON public.staff_account_events;
CREATE POLICY "Active Admins can view staff account events"
    ON public.staff_account_events
    FOR SELECT TO authenticated
    USING (public.has_staff_role(ARRAY['Admin']::text[]));

CREATE OR REPLACE FUNCTION public.has_staff_role(allowed_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.staff AS s
        WHERE s.auth_user_id = (SELECT auth.uid())
          AND s.is_active = true
          AND s.access_status = 'active'
          AND s.provisioning_status = 'active'
          AND (
              s.access_revoked_before IS NULL
              OR COALESCE(NULLIF((SELECT auth.jwt() ->> 'iat'), '')::double precision, 0)
                 >= EXTRACT(EPOCH FROM s.access_revoked_before)
          )
          AND (s.role = 'Admin' OR s.role = ANY(allowed_roles))
    );
$function$;

REVOKE ALL ON FUNCTION public.has_staff_role(text[])
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_staff_role(text[])
    TO authenticated, service_role;

-- Serialize Admin removals so two concurrent account changes cannot both
-- pass a read-then-write "last Admin" check.
CREATE OR REPLACE FUNCTION public.protect_last_active_staff_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_old_effective boolean;
    v_new_effective boolean;
    v_remaining integer;
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext('progear:last-active-admin')::bigint
    );

    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Staff records are retained for audit and historical transaction attribution.';
    END IF;

    v_old_effective := OLD.role = 'Admin'
        AND OLD.is_active
        AND OLD.access_status = 'active'
        AND OLD.provisioning_status = 'active';
    v_new_effective := NEW.role = 'Admin'
        AND NEW.is_active
        AND NEW.access_status = 'active'
        AND NEW.provisioning_status = 'active';

    IF v_old_effective AND NOT v_new_effective THEN
        SELECT count(*) INTO v_remaining
        FROM public.staff s
        WHERE s.id <> OLD.id
          AND s.role = 'Admin'
          AND s.is_active
          AND s.access_status = 'active'
          AND s.provisioning_status = 'active';

        IF v_remaining = 0 THEN
            RAISE EXCEPTION 'The last active ProGear Admin cannot be removed or suspended.';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.protect_last_active_staff_admin()
    FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS protect_last_active_staff_admin ON public.staff;
CREATE TRIGGER protect_last_active_staff_admin
    BEFORE UPDATE OF role, is_active, access_status, provisioning_status
        OR DELETE ON public.staff
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_last_active_staff_admin();

NOTIFY pgrst, 'reload schema';
COMMIT;
