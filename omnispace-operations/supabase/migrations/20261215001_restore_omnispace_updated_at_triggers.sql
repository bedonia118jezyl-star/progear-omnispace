-- Reconcile the migration history with the Dec 14 live schema export.
-- The function and triggers already exist in that export. CREATE OR REPLACE
-- makes this safe to apply to a database that already has the definitions.

CREATE OR REPLACE FUNCTION public.omnispace_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_omnispace_set_updated_at
BEFORE UPDATE ON public.business_settings
FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();

CREATE OR REPLACE TRIGGER trg_omnispace_set_updated_at
BEFORE UPDATE ON public.courier_damage_claims
FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();

CREATE OR REPLACE TRIGGER trg_omnispace_set_updated_at
BEFORE UPDATE ON public.inventory_stock
FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();

CREATE OR REPLACE TRIGGER trg_omnispace_set_updated_at
BEFORE UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();

CREATE OR REPLACE TRIGGER trg_omnispace_set_updated_at
BEFORE UPDATE ON public.purchases
FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();

CREATE OR REPLACE TRIGGER trg_omnispace_set_updated_at
BEFORE UPDATE ON public.return_condition_inventory_stock
FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();

CREATE OR REPLACE TRIGGER trg_omnispace_set_updated_at
BEFORE UPDATE ON public.supplier_return_claims
FOR EACH ROW EXECUTE FUNCTION public.omnispace_set_updated_at();

-- Preserve the function privileges recorded in the Dec 14 export.
GRANT ALL ON FUNCTION public.omnispace_set_updated_at() TO anon;
GRANT ALL ON FUNCTION public.omnispace_set_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.omnispace_set_updated_at() TO service_role;
