
BEGIN;

ALTER TABLE public.staff
ADD COLUMN IF NOT EXISTS location_id bigint;

ALTER TABLE public.staff
ADD CONSTRAINT staff_location_id_fkey
FOREIGN KEY (location_id)
REFERENCES public.inventory_locations(id)
ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_staff_location_id
ON public.staff(location_id);

COMMENT ON COLUMN public.staff.location_id IS
'Assigned store location used to authorize staff POS transactions.';

NOTIFY pgrst, 'reload schema';

COMMIT;
