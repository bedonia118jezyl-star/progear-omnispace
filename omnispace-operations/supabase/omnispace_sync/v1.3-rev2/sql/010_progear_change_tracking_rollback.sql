-- =====================================================================
-- Rollback of 010_progear_change_tracking.sql, package v1.3-rev2.
-- Run it only after 030 and 020 are removed (see INSTALL.md, "Switching OmniSpace off").
-- Removes the two indexes, the six trg_omnispace_updated_at triggers and the six updated_at columns that 010 added.
-- Keeps products.updated_at, purchases.updated_at, ProGear's function public.omnispace_set_updated_at() and
-- ProGear's own trg_omnispace_set_updated_at triggers. Safe to run more than once.
-- =====================================================================
begin;

do $$
begin
  if exists (select 1 from pg_namespace where nspname in ('omnispace_api', 'omnispace_sync')) then
    raise exception 'Remove 030 (omnispace_sync) and 020 (omnispace_api) first: the adapter reads these columns.';
  end if;
end $$;

drop index if exists public.sales_updated_at_id_idx;
drop index if exists public.sale_items_updated_at_id_idx;

do $$
declare t text;
begin
  foreach t in array array['product_variants','purchase_items','sales','sale_items','returns','return_items'] loop
    execute format('drop trigger if exists trg_omnispace_updated_at on public.%I', t);
    execute format('alter table public.%I drop column if exists updated_at', t);
  end loop;
end $$;

commit;
