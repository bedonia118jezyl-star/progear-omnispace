-- Revert 20261215001_restore_omnispace_updated_at_triggers.sql.
-- DROP FUNCTION uses RESTRICT so unexpected dependent triggers stop the rollback.

DROP TRIGGER IF EXISTS trg_omnispace_set_updated_at ON public.business_settings;
DROP TRIGGER IF EXISTS trg_omnispace_set_updated_at ON public.courier_damage_claims;
DROP TRIGGER IF EXISTS trg_omnispace_set_updated_at ON public.inventory_stock;
DROP TRIGGER IF EXISTS trg_omnispace_set_updated_at ON public.products;
DROP TRIGGER IF EXISTS trg_omnispace_set_updated_at ON public.purchases;
DROP TRIGGER IF EXISTS trg_omnispace_set_updated_at ON public.return_condition_inventory_stock;
DROP TRIGGER IF EXISTS trg_omnispace_set_updated_at ON public.supplier_return_claims;

DROP FUNCTION public.omnispace_set_updated_at();
