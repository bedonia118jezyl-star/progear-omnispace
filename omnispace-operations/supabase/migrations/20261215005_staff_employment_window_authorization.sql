BEGIN;

-- Employment dates are independent of access suspension and invitation state.
-- A future hire or a past end date cannot authorize new staff actions even if
-- an account's booleans are accidentally left active.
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
          AND (s.employment_start_date IS NULL OR s.employment_start_date <= CURRENT_DATE)
          AND (s.employment_end_date IS NULL OR s.employment_end_date >= CURRENT_DATE)
          AND s.access_status = 'active'
          AND s.provisioning_status = 'active'
          AND (
              s.access_revoked_before IS NULL
              OR COALESCE(NULLIF((SELECT auth.jwt() ->> 'iat'), '')::bigint, 0)
                 >= floor(EXTRACT(EPOCH FROM s.access_revoked_before))::bigint + 1
          )
          AND (s.role = 'Admin' OR s.role = ANY(allowed_roles))
    );
$function$;

REVOKE ALL ON FUNCTION public.has_staff_role(text[])
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_staff_role(text[])
    TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
