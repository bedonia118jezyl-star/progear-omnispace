BEGIN;

-- JWT iat is integer-second precision. Require the first full second after a
-- revocation so a token minted in the same second can never survive it.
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
