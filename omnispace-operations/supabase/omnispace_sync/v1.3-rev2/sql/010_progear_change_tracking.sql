-- =====================================================================
-- ProGear Sports PH: change tracking for OmniSpace, package v1.3-rev2 (rebuilt 15 Dec 2026)
-- Written for ProGear's live schema export of 14 Dec 2026 (SHA-256 c2450ef0...2b90).
--
-- STATUS: for ProGear's review. Tested only on a LOCAL PostgreSQL 16 copy of that export.
--
-- WHAT IT DOES (additive only):
--   1. Adds updated_at timestamptz NOT NULL DEFAULT now() to six tables that have no such column today:
--      product_variants, purchase_items, sales, sale_items, returns, return_items.
--   2. Adds trigger trg_omnispace_updated_at (BEFORE INSERT OR UPDATE) to each of the six. It calls ProGear's own
--      function public.omnispace_set_updated_at(), the one ProGear's trg_omnispace_set_updated_at already uses,
--      so this script adds no function to public.
--   3. Fills updated_at from dates the rows already hold (below).
--   4. Adds two paging indexes: sales (updated_at, id) and sale_items (updated_at, id).
--
-- WHAT IT DOES NOT DO:
--   * It changes no existing column, value, constraint, policy, grant, function or trigger.
--     ProGear's trg_omnispace_set_updated_at on products, purchases, inventory_stock and the other tables is kept.
--   * It stops, changing nothing, if ProGear's function or its trigger on products or purchases is missing,
--     or if any of the six tables already has an updated_at column.
--   * ProGear's own triggers on the six tables are paused only while the backfill runs, then put back exactly as
--     they were (same enabled mode) in the same transaction, so the backfill re-validates nothing.
--   * It grants nothing to anon, authenticated or service_role and reads no personal data.
--
-- BACKFILL:
--   sales             latest of order_date and created_at
--   sale_items        the parent sale's value
--   returns           latest of return_date, created_at, approved_at and the return's last processed refund
--   return_items      latest of the parent return's value and disposition_processed_at
--   product_variants  created_at
--   purchase_items    created_at
--
-- Runs as one transaction. Rollback: 010_progear_change_tracking_rollback.sql.
-- =====================================================================
begin;

do $$
declare t text;
begin
  if to_regprocedure('public.omnispace_set_updated_at()') is null then
    raise exception 'ProGear function public.omnispace_set_updated_at() is missing. Nothing was changed.';
  end if;
  foreach t in array array['products', 'purchases'] loop
    if not exists (select 1 from pg_trigger
                   where tgrelid = ('public.' || t)::regclass and tgname = 'trg_omnispace_set_updated_at'
                     and not tgisinternal) then
      raise exception 'ProGear trigger trg_omnispace_set_updated_at is missing on public.%. Nothing was changed.', t;
    end if;
  end loop;
  foreach t in array array['product_variants','purchase_items','sales','sale_items','returns','return_items'] loop
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = t and column_name = 'updated_at') then
      raise exception 'public.% already has an updated_at column; this script was written for a schema without it. Nothing was changed.', t;
    end if;
  end loop;
end $$;

-- ---------- 1. columns (nullable first, so the backfill fills them before NOT NULL is set) ----------
alter table public.product_variants add column updated_at timestamptz;
alter table public.purchase_items   add column updated_at timestamptz;
alter table public.sales            add column updated_at timestamptz;
alter table public.sale_items       add column updated_at timestamptz;
alter table public.returns          add column updated_at timestamptz;
alter table public.return_items     add column updated_at timestamptz;

-- ---------- 2. backfill, with ProGear's own triggers on the six tables paused ----------
create temp table omnispace_paused_trigger on commit drop as
select c.relname::text as tbl, t.tgname::text as tgname, t.tgenabled::text as mode
from pg_trigger t join pg_class c on c.oid = t.tgrelid
where c.relnamespace = 'public'::regnamespace and not t.tgisinternal and t.tgenabled <> 'D'
  and c.relname = any (array['product_variants','purchase_items','sales','sale_items','returns','return_items']);
do $$
declare r record;
begin
  for r in select * from omnispace_paused_trigger loop
    execute format('alter table public.%I disable trigger %I', r.tbl, r.tgname);
  end loop;
end $$;

update public.sales set updated_at = greatest(order_date, created_at, '-infinity'::timestamptz);
update public.sales set updated_at = now() where updated_at = '-infinity'::timestamptz;
update public.sale_items i set updated_at = s.updated_at from public.sales s where s.id = i.sale_id;
update public.returns r
   set updated_at = coalesce(greatest(r.return_date, r.created_at, r.approved_at,
         (select max(t.processed_at) from public.refund_transactions t where t.return_id = r.id)), now());
update public.return_items i set updated_at = greatest(r.updated_at, i.disposition_processed_at)
  from public.returns r where r.id = i.return_id;
update public.product_variants set updated_at = coalesce(created_at, now());
update public.purchase_items   set updated_at = coalesce(created_at, now());
update public.sale_items       set updated_at = now() where updated_at is null;
update public.return_items     set updated_at = now() where updated_at is null;

do $$
declare r record;
begin
  for r in select * from omnispace_paused_trigger loop
    execute format('alter table public.%I enable %s trigger %I', r.tbl,
                   case r.mode when 'A' then 'always' when 'R' then 'replica' else '' end, r.tgname);
  end loop;
end $$;

-- ---------- 3. NOT NULL + default, then the triggers ----------
do $$
declare t text;
begin
  foreach t in array array['product_variants','purchase_items','sales','sale_items','returns','return_items'] loop
    execute format('alter table public.%I alter column updated_at set default now(), '
                   'alter column updated_at set not null', t);
    execute format('create trigger trg_omnispace_updated_at before insert or update on public.%I '
                   'for each row execute function public.omnispace_set_updated_at()', t);
  end loop;
end $$;

-- ---------- 4. paging indexes ----------
create index sales_updated_at_id_idx      on public.sales (updated_at, id);
create index sale_items_updated_at_id_idx on public.sale_items (updated_at, id);

commit;
