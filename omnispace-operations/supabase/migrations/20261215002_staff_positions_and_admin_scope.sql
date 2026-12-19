BEGIN;

-- Keep authorization roles separate from job titles and workplace assignment.
ALTER TABLE public.staff
    ADD COLUMN IF NOT EXISTS job_title text,
    ADD COLUMN IF NOT EXISTS employment_start_date date,
    ADD COLUMN IF NOT EXISTS employment_end_date date;

-- An Admin's workplace is the whole ProGear organization. Preserve the auth
-- relationship while removing any obsolete store-only assignment.
ALTER TABLE public.staff
    DROP CONSTRAINT IF EXISTS staff_employment_dates_check;
ALTER TABLE public.staff
    ADD CONSTRAINT staff_employment_dates_check
    CHECK (employment_end_date IS NULL OR employment_start_date IS NULL OR employment_end_date >= employment_start_date);

COMMENT ON COLUMN public.staff.job_title IS
    'Employee position title; authorization remains controlled by role.';
COMMENT ON COLUMN public.staff.location_id IS
    'Primary workplace assignment; NULL is permitted for organization-wide Admin accounts.';
COMMENT ON COLUMN public.staff.employment_start_date IS
    'Employment start date used when attributing historical operational activity.';
COMMENT ON COLUMN public.staff.employment_end_date IS
    'Employment end date; NULL means the employee remains active.';

-- Database role checks must implement the same Admin wildcard as FastAPI and
-- the frontend. This remains scoped to active ProGear staff only.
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
          AND (s.role = 'Admin' OR s.role = ANY(allowed_roles))
    );
$function$;

REVOKE ALL ON FUNCTION public.has_staff_role(text[])
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_staff_role(text[])
    TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
