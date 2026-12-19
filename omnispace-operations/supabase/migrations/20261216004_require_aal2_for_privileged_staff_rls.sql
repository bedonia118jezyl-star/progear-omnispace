BEGIN;

-- RLS-level safeguard for direct authenticated Data API access. Manager and
-- Admin policies cannot pass at AAL1; other staff and customer ownership
-- policies keep their existing assurance behavior.
CREATE OR REPLACE FUNCTION public.is_active_staff()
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
          AND (s.employment_start_date IS NULL OR s.employment_start_date <= (now() AT TIME ZONE 'Asia/Manila')::date)
          AND (s.employment_end_date IS NULL OR s.employment_end_date >= (now() AT TIME ZONE 'Asia/Manila')::date)
          AND s.access_status = 'active'
          AND s.provisioning_status = 'active'
          AND (
              s.access_revoked_before IS NULL
              OR COALESCE(NULLIF((SELECT auth.jwt() ->> 'iat'), '')::bigint, 0)
                 >= floor(EXTRACT(EPOCH FROM s.access_revoked_before))::bigint + 1
          )
          AND (
              s.role NOT IN ('Admin', 'Manager')
              OR (SELECT auth.jwt() ->> 'aal') = 'aal2'
          )
    );
$function$;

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
          AND (s.employment_start_date IS NULL OR s.employment_start_date <= (now() AT TIME ZONE 'Asia/Manila')::date)
          AND (s.employment_end_date IS NULL OR s.employment_end_date >= (now() AT TIME ZONE 'Asia/Manila')::date)
          AND s.access_status = 'active'
          AND s.provisioning_status = 'active'
          AND (
              s.access_revoked_before IS NULL
              OR COALESCE(NULLIF((SELECT auth.jwt() ->> 'iat'), '')::bigint, 0)
                 >= floor(EXTRACT(EPOCH FROM s.access_revoked_before))::bigint + 1
          )
          AND (s.role = 'Admin' OR s.role = ANY(allowed_roles))
          AND (
              s.role NOT IN ('Admin', 'Manager')
              OR (SELECT auth.jwt() ->> 'aal') = 'aal2'
          )
    );
$function$;

REVOKE ALL ON FUNCTION public.is_active_staff() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.has_staff_role(text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_active_staff(), public.has_staff_role(text[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
