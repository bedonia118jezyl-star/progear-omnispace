-- =====================================================================
-- ProGear Sports PH -> OmniSpace source integration contract v1.3 (read-only adapter), package v1.3-rev2
-- Rebuilt 15 Dec 2026 for ProGear's live schema export of 14 Dec 2026 (SHA-256 c2450ef0...2b90).
--
-- STATUS: for ProGear's review. Tested only on a LOCAL PostgreSQL 16 copy of that export.
-- Requires 010_progear_change_tracking.sql of package v1.3-rev2. Everything lives in schema omnispace_api;
-- nothing in public changes. Safe to run more than once.
--
-- RULES (owner's confirmed answers Q1-Q13 of 14 Dec 2026 and ProGear's database code):
--   R1  Status (Q6): Pending -> Pending; Confirmed, Processing, Ready for Pickup -> Processing;
--       Completed -> Completed; Cancelled -> Cancelled. An unknown status is withheld.
--   R2  Channel (Q2): sales.sales_channel, 'Online' or 'Walk-in'. supports.channel = true.
--   R3  Tax (Q7): tax-exclusive. Each line's tax_amount is sales.tax_amount split by largest remainder, weighted by
--       the line's (gross - discount + shipping share), so the lines add up exactly to the tax the customer paid.
--   R4  Shipping: sales.delivery_fee split by largest remainder weighted by line gross (by quantity when the
--       order's gross is 0); the earlier line wins a tie.
--   R5  Discount (Q4, Q12): each line's sale_items.discount_amount exactly as ProGear's checkout stores it. If an
--       order's line discounts do not add up to sales.discount, or a line discount is negative or larger than the
--       line's quantity x unit price, the whole order is withheld (DISCOUNT_LINES_MISMATCH, listed in v_withheld).
--   R6  customer_ref = 'PSG-CUST-' || customer_id; null for walk-in guests. No name, contact or address is read.
--   R7  Cost (Q3): sale_item_cost_layers. unit_cost = the line's FIFO cost per unit (quantity-weighted, rounded
--       to centavos), cost_basis at_sale, only when the layers cover the line's whole quantity; otherwise null and
--       not_tracked, never 0.00. Gaps are listed in v_cost_gaps.
--   R8  Control totals: Completed sales by Manila date of order_date; gross minus sales.discount; no tax, no
--       delivery fee; returns are reported separately.
--   R9  Returns (Q8): only Approved or Completed returns count; any other status is sent with is_deleted true, so a
--       return later rejected stops counting. returned_at = returns.approved_at (return_date if not yet set).
--       reason = returns.return_reason, one of ProGear's 7 fixed categories (never the free-text reason).
--       refund_amount = returns.refund_amount split over the return's lines by discounted line value
--       ((subtotal - discount_amount) / quantity x returned quantity), the same ceiling process_return_refund uses.
--       tax_refunded "0.00".
--   R10 Products: one per variant. category = department, brand = brand. unit_cost = the variant's latest
--       inventory cost layer (by received_at), cost_basis standard; else not_tracked.
--   R11 Inventory (Q10): one snapshot per variant for today's Manila date, summed over all locations;
--       reorder_level null; unit_cost as R10. inventory_history = false.
--   R12 Expenses and targets (Q9): not supported (declared false).
--
-- CHANGE DETECTION: sales, sale_items, returns, return_items, product_variants (updated_at added by 010);
--   products and inventory_stock (ProGear's own updated_at and trigger); sale_item_cost_layers,
--   inventory_cost_layers, departments and brands (created_at; ProGear's code only inserts these or, for
--   inventory_cost_layers, changes quantity_remaining, which this adapter does not send).
--
-- KNOWN LIMITS (agreed working rules make them rare; tell OmniSpace if one happens):
--   * Deleted rows are not sent (Q13: cancel, don't delete). A deleted sale stays in OmniSpace until OmniSpace
--     re-syncs that date range.
--   * Renaming a department or brand is picked up only when its products next change.
--   * A commit more than 60 seconds after its own timestamps can be missed by a sync window; OmniSpace overlaps
--     its windows.
--   * Today's inventory snapshot appears after Manila midnight even when no stock moved; past days are not kept.
--   * Payment method is sales.payment_method as recorded at checkout.
-- =====================================================================
begin;

do $$
declare t text;
begin
  foreach t in array array['product_variants','sales','sale_items','returns','return_items'] loop
    if not exists (select 1 from pg_trigger where tgrelid = ('public.' || t)::regclass
                   and tgname = 'trg_omnispace_updated_at' and not tgisinternal) then
      raise exception 'Run 010_progear_change_tracking.sql (v1.3-rev2) before this script (missing on public.%).', t;
    end if;
  end loop;
end $$;

create schema if not exists omnispace_api;
revoke all on schema omnispace_api from public, anon, authenticated;

-- Views are rebuilt from scratch on every run (they hold no data).
drop view if exists omnispace_api.v_order_lines, omnispace_api.v_returns, omnispace_api.v_products,
  omnispace_api.v_inventory_snapshots, omnispace_api.v_control_totals, omnispace_api.v_expenses,
  omnispace_api.v_targets, omnispace_api.v_withheld, omnispace_api.v_cost_gaps, omnispace_api.v_subtotal_mismatch,
  omnispace_api.v_return_calc, omnispace_api.v_line_calc, omnispace_api.v_variant_cost cascade;

-- ---------- settings ----------
create table if not exists omnispace_api.config (key text primary key, value text not null);
insert into omnispace_api.config values ('organization_code', 'PSG'), ('currency_code', 'PHP')
on conflict (key) do nothing;
alter table omnispace_api.config enable row level security;

create table if not exists omnispace_api.status_map (
  source_status text primary key,
  order_status  text not null check (order_status in ('Pending','Processing','Completed','Cancelled'))
);
delete from omnispace_api.status_map;   -- R1: rebuild exactly
insert into omnispace_api.status_map values
  ('Pending','Pending'), ('Confirmed','Processing'), ('Processing','Processing'),
  ('Ready for Pickup','Processing'), ('Completed','Completed'), ('Cancelled','Cancelled');
alter table omnispace_api.status_map enable row level security;

-- ---------- helpers ----------
drop function if exists omnispace_api.money(numeric);
create or replace function omnispace_api.ms(ts timestamptz) returns timestamptz
language sql immutable set search_path = '' as $$ select date_trunc('milliseconds', ts) $$;
create or replace function omnispace_api.iso(ts timestamptz) returns text
language sql immutable set search_path = '' as $$
  select to_char(date_trunc('milliseconds', ts) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;
create or replace function omnispace_api.money_c(c numeric) returns text   -- centavos -> "1234.50"
language sql immutable set search_path = '' as $$ select to_char(c / 100.0, 'FM999999999990.00') $$;
create or replace function omnispace_api.cents(p numeric) returns numeric   -- pesos (numeric(12,2)) -> centavos
language sql immutable set search_path = '' as $$ select round(p * 100) $$;
create or replace function omnispace_api.manila_date(ts timestamptz) returns date
language sql immutable set search_path = '' as $$ select (ts at time zone 'Asia/Manila')::date $$;
create or replace function omnispace_api.manila_day_start() returns timestamptz
language sql stable set search_path = '' as $$
  select (date_trunc('day', now() at time zone 'Asia/Manila')) at time zone 'Asia/Manila' $$;
create or replace function omnispace_api.ok_id(t text) returns boolean   -- contract id: 1-64 chars, no edge spaces
language sql immutable set search_path = '' as $$
  select t is not null and length(t) between 1 and 64 and t = btrim(t) and t !~ '^\s|\s$' $$;

-- ---------- order lines: amounts per line (R3, R4, R5, R7) ----------
create view omnispace_api.v_line_calc as
with cost as (
  select k.sale_item_id, sum(k.quantity) as q, sum(k.quantity * k.unit_cost) as total, max(k.created_at) as stamp
  from public.sale_item_cost_layers k group by k.sale_item_id
), l as (
  select si.id as sale_item_id, si.sale_id, si.variant_id, si.quantity, si.unit_price, si.subtotal,
         si.discount_amount,
         omnispace_api.cents(si.unit_price) as unit_c,
         si.quantity * omnispace_api.cents(si.unit_price) as gross_c,
         omnispace_api.cents(si.discount_amount) as line_disc_c,
         (pv.id is not null) as variant_known,
         s.order_number, s.order_date, s.status, s.payment_method, s.customer_id, s.sales_channel,
         omnispace_api.cents(s.discount) as disc_c, omnispace_api.cents(s.delivery_fee) as ship_c,
         omnispace_api.cents(s.tax_amount) as tax_c,
         c.q as cost_q, c.total as cost_total,
         -- a line's amounts depend on every line of its sale, so every line carries the sale's latest change
         greatest(s.updated_at, max(si.updated_at) over w, max(c.stamp) over w) as stamp,
         row_number() over (partition by si.sale_id order by si.id) as line_no,
         sum(si.quantity * omnispace_api.cents(si.unit_price)) over w as base_gross,
         sum(si.quantity::numeric) over w as base_qty,
         sum(omnispace_api.cents(si.discount_amount)) over w as line_disc_sum,
         bool_or(si.discount_amount is null or si.discount_amount < 0
                 or omnispace_api.cents(si.discount_amount) > si.quantity * omnispace_api.cents(si.unit_price)) over w
           as bad_line_disc
  from public.sale_items si
  join public.sales s on s.id = si.sale_id
  left join public.product_variants pv on pv.id = si.variant_id
  left join cost c on c.sale_item_id = si.id
  window w as (partition by si.sale_id)
), s1 as (
  select l.*,
         (bad_line_disc or line_disc_sum is distinct from coalesce(disc_c, 0)) as disc_refused,
         case when ship_c = 0 then 0 when base_gross > 0 then div(ship_c * gross_c, base_gross)
              else div(ship_c * quantity, base_qty) end as s_floor,
         case when ship_c = 0 then 0 when base_gross > 0 then mod(ship_c * gross_c, base_gross)
              else mod(ship_c * quantity, base_qty) end as s_rem
  from l
), r1 as (
  select s1.*,
         ship_c - sum(s_floor) over (partition by sale_id) as s_left,
         row_number() over (partition by sale_id order by s_rem desc, line_no) as s_rank
  from s1
), a1 as (
  select r1.*,
         case when disc_refused then 0 else line_disc_c end as discount_c,
         s_floor + case when s_rank <= s_left then 1 else 0 end as shipping_c
  from r1
), t1 as (   -- R3: tax weights = line net + its shipping share
  select a1.*, gross_c - discount_c + shipping_c as tax_w,
         sum(gross_c - discount_c + shipping_c) over (partition by sale_id) as tax_base
  from a1
), t2 as (
  select t1.*,
         (not disc_refused and tax_c > 0 and tax_base <= 0) as tax_refused,
         case when tax_c = 0 or tax_base <= 0 then 0 else div(tax_c * tax_w, tax_base) end as x_floor,
         case when tax_c = 0 or tax_base <= 0 then 0 else mod(tax_c * tax_w, tax_base) end as x_rem
  from t1
), t3 as (
  select t2.*,
         tax_c - sum(x_floor) over (partition by sale_id) as x_left,
         row_number() over (partition by sale_id order by x_rem desc, line_no) as x_rank
  from t2
)
select sale_item_id, sale_id, variant_id, variant_known, line_no, quantity, unit_price, subtotal, unit_c, gross_c,
       order_number, order_date, status, payment_method, customer_id, sales_channel, stamp,
       disc_c, ship_c, tax_c, base_gross, line_disc_c, line_disc_sum, disc_refused, tax_refused,
       case when disc_refused then null else discount_c end as discount_c,
       shipping_c,
       case when disc_refused or tax_refused then null
            else x_floor + case when x_rank <= x_left then 1 else 0 end end as tax_line_c,
       cost_q, cost_total,
       case when cost_q = quantity then round(cost_total / quantity, 2) end as unit_cost
from t3;

create view omnispace_api.v_order_lines as
select omnispace_api.ms(c.stamp) as source_updated_at,
       c.sale_item_id::text as record_key,
       jsonb_build_object(
         'source_order_id',      c.order_number,
         'source_order_line_id', c.sale_item_id::text,
         'line_no',              c.line_no,
         'order_ts',             omnispace_api.iso(c.order_date),
         'order_status',         m.order_status,
         'source_status',        c.status,
         'channel_type',         case when c.sales_channel in ('Online', 'Walk-in') then c.sales_channel end,  -- R2
         'platform', null, 'region', null, 'province', null, 'city', null,
         'payment_method',       case when length(c.payment_method) <= 64 then c.payment_method end,
         'customer_ref',         case when c.customer_id is not null then 'PSG-CUST-' || c.customer_id end,  -- R6
         'source_product_id',    c.variant_id::text,
         'product_identity',     case when c.variant_known then 'known' else 'deleted_or_unknown' end,
         'quantity',             c.quantity,
         'unit_price',           omnispace_api.money_c(c.unit_c),
         'discount_amount',      omnispace_api.money_c(c.discount_c),
         'discount_basis',       'tracked',
         'tax_amount',           omnispace_api.money_c(c.tax_line_c),
         'shipping_fee',         omnispace_api.money_c(c.shipping_c),
         'unit_cost',            case when c.unit_cost is not null then omnispace_api.money_c(c.unit_cost * 100) end,
         'cost_basis',           case when c.unit_cost is not null then 'at_sale' else 'not_tracked' end,
         'currency_code',        'PHP',
         'source_updated_at',    omnispace_api.iso(c.stamp),
         'is_deleted',           false
       ) as record
from omnispace_api.v_line_calc c
join omnispace_api.status_map m on m.source_status = c.status
where not c.disc_refused and not c.tax_refused and omnispace_api.ok_id(c.order_number);

-- ---------- returns (R9) ----------
create view omnispace_api.v_return_calc as
with b as (
  select ri.id as ri_id, ri.return_id, ri.sale_item_id, ri.quantity, ri.restock,
         r.return_number, r.return_date, r.approved_at, r.return_reason, r.status, r.sale_id,
         omnispace_api.cents(r.refund_amount) as refund_c,
         si.sale_id as item_sale_id, si.variant_id, s.order_number, s.sales_channel,
         (si.subtotal - si.discount_amount) / nullif(si.quantity, 0) * ri.quantity * 100 as w_exact,  -- R9 ceiling
         round((si.subtotal - si.discount_amount) / nullif(si.quantity, 0) * ri.quantity * 100) as w_c,
         greatest(r.updated_at, max(ri.updated_at) over w, max(si.updated_at) over w, s.updated_at) as stamp
  from public.return_items ri
  join public.returns r on r.id = ri.return_id
  join public.sale_items si on si.id = ri.sale_item_id
  join public.sales s on s.id = r.sale_id
  window w as (partition by ri.return_id)
), f as (
  select b.*, sum(w_c) over (partition by return_id) as base_c,
         sum(w_exact) over (partition by return_id) as ceiling_c,
         row_number() over (partition by return_id order by ri_id) as ln
  from b
), g as (
  select f.*,
         case when bool_or(item_sale_id <> sale_id) over (partition by return_id) then 'RETURN_LINE_SALE_MISMATCH'
              when refund_c > 0 and coalesce(base_c, 0) <= 0 then 'ZERO_WEIGHT_WITH_REFUND'
              when refund_c > ceiling_c then 'REFUND_EXCEEDS_RETURNED_SUBTOTAL' end as refusal
  from f
), h as (
  select g.*,
         case when refusal is null and refund_c > 0 then div(refund_c * w_c, base_c) else 0 end as floor_c,
         case when refusal is null and refund_c > 0 then mod(refund_c * w_c, base_c) else 0 end as rem_c
  from g
), i as (
  select h.*, refund_c - sum(floor_c) over (partition by return_id) as leftover,
         row_number() over (partition by return_id order by rem_c desc, ln) as rk
  from h
)
select i.*, case when refusal is null and refund_c > 0
                 then floor_c + case when rk <= leftover then 1 else 0 end else 0 end as alloc_c
from i;

create view omnispace_api.v_returns as
select omnispace_api.ms(x.stamp) as source_updated_at,
       x.ri_id::text as record_key,
       jsonb_build_object(
         'source_return_id',      x.return_number,
         'source_return_line_id', x.ri_id::text,
         'source_order_id',       x.order_number,
         'source_order_line_id',  x.sale_item_id::text,
         'source_product_id',     x.variant_id::text,
         'return_quantity',       x.quantity,
         'refund_amount',         omnispace_api.money_c(x.alloc_c),
         'tax_refunded',          '0.00',
         'reason',                case when x.return_reason in ('Damaged', 'Defective', 'Wrong Item', 'Missing Parts',
                                                                'Not as Described', 'Changed Mind', 'Other')
                                       then x.return_reason end,
         'restocked',             x.restock,
         'returned_at',           omnispace_api.iso(coalesce(x.approved_at, x.return_date)),
         'currency_code',         'PHP',
         'channel_type',          case when x.sales_channel in ('Online', 'Walk-in') then x.sales_channel end,
         'source_updated_at',     omnispace_api.iso(x.stamp),
         'is_deleted',            x.status not in ('Approved', 'Completed')
       ) as record
from omnispace_api.v_return_calc x
where x.refusal is null and omnispace_api.ok_id(x.return_number) and omnispace_api.ok_id(x.order_number);

-- ---------- product cost: latest inventory cost layer (R10) ----------
create view omnispace_api.v_variant_cost as
select v.id as variant_id,
       (select k2.unit_cost from public.inventory_cost_layers k2 where k2.variant_id = v.id
         order by k2.received_at desc nulls last, k2.id desc limit 1) as unit_cost,
       (select max(k3.created_at) from public.inventory_cost_layers k3 where k3.variant_id = v.id) as stamp
from public.product_variants v;

create view omnispace_api.v_products as
select omnispace_api.ms(x.stamp) as source_updated_at, x.variant_id::text as record_key,
       jsonb_build_object(
         'source_product_id', x.variant_id::text,
         'sku',               case when length(x.sku) <= 64 then x.sku end,
         'product_name',      left(x.product_name || coalesce(' (' || nullif(concat_ws(', ', x.size, x.color, x.material), '') || ')', ''), 200),
         'category',          x.department,
         'subcategory',       null,
         'brand',             x.brand,
         'list_price',        omnispace_api.money_c(omnispace_api.cents(x.price)),
         'unit_cost',         case when x.unit_cost is not null then omnispace_api.money_c(omnispace_api.cents(x.unit_cost)) end,
         'cost_basis',        case when x.unit_cost is not null then 'standard' else 'not_tracked' end,
         'is_active',         x.p_active and x.v_active,
         'source_updated_at', omnispace_api.iso(x.stamp),
         'is_deleted',        false
       ) as record
from (
  select v.id as variant_id, v.sku, v.price, v.size, v.color, v.material, v.is_active as v_active,
         p.name as product_name, p.is_active as p_active, d.name as department, b.name as brand, vc.unit_cost,
         greatest(v.updated_at, coalesce(p.updated_at, p.created_at), d.created_at, b.created_at, vc.stamp) as stamp
  from public.product_variants v
  join public.products p on p.id = v.product_id
  left join public.departments d on d.id = p.department_id
  left join public.brands b on b.id = p.brand_id
  left join omnispace_api.v_variant_cost vc on vc.variant_id = v.id
) x;

-- ---------- inventory: today's Manila date, summed over locations (R11) ----------
create view omnispace_api.v_inventory_snapshots as
select omnispace_api.ms(x.stamp) as source_updated_at,
       omnispace_api.manila_date(now())::text || '|' || x.variant_id::text as record_key,
       jsonb_build_object(
         'snapshot_date',     omnispace_api.manila_date(now())::text,
         'source_product_id', x.variant_id::text,
         'quantity_on_hand',  x.on_hand,
         'quantity_reserved', x.reserved,
         'reorder_level',     null,
         'unit_cost',         case when x.unit_cost is not null then omnispace_api.money_c(omnispace_api.cents(x.unit_cost)) end,
         'cost_basis',        case when x.unit_cost is not null then 'standard' else 'not_tracked' end,
         'currency_code',     'PHP',
         'source_updated_at', omnispace_api.iso(x.stamp)
       ) as record
from (
  select st.variant_id, sum(st.quantity_on_hand) as on_hand, greatest(sum(st.quantity_reserved), 0) as reserved,
         vc.unit_cost,
         greatest(max(st.updated_at), vc.stamp, omnispace_api.manila_day_start()) as stamp
  from public.inventory_stock st
  join public.product_variants v on v.id = st.variant_id
  left join omnispace_api.v_variant_cost vc on vc.variant_id = st.variant_id
  group by st.variant_id, vc.unit_cost, vc.stamp
) x;

-- ---------- control totals (R8) ----------
-- Computed from the sales themselves (sum of line gross minus the order discount), independent of the per-line
-- split, so a withheld line shows up as a reconciliation difference.
create view omnispace_api.v_control_totals as
with o as (
  select omnispace_api.manila_date(c.order_date) as d, c.sale_id,
         min(m.order_status) as order_status, count(*) as n, max(c.base_gross) as gross, max(c.disc_c) as disc,
         max(c.stamp) as stamp
  from omnispace_api.v_line_calc c
  left join omnispace_api.status_map m on m.source_status = c.status
  group by 1, 2
), t as (
  select o.d,
         coalesce(sum(o.n) filter (where o.order_status = 'Completed'), 0) as lines,
         coalesce(sum(greatest(o.gross - o.disc, 0)) filter (where o.order_status = 'Completed'), 0) as net_c,
         max(o.stamp) as stamp
  from o group by o.d
)
select omnispace_api.ms(t.stamp) as source_updated_at, t.d::text as record_key,
       jsonb_build_object(
         'control_date',      t.d::text,
         'order_lines',       t.lines,
         'net_sales',         omnispace_api.money_c(t.net_c),
         'currency_code',     'PHP',
         'source_updated_at', omnispace_api.iso(t.stamp)
       ) as record
from t;

-- ---------- not supported by this source (declared false in meta, R12) ----------
create view omnispace_api.v_expenses as
  select null::timestamptz as source_updated_at, null::text as record_key, null::jsonb as record where false;
create view omnispace_api.v_targets as
  select null::timestamptz as source_updated_at, null::text as record_key, null::jsonb as record where false;

-- ---------- diagnostics for ProGear (not served through the API; used by acceptance check 4.4) ----------
create view omnispace_api.v_withheld as
select 'order_lines'::text as entity, c.sale_item_id::text as record_key, c.order_number as reference,
       case when c.disc_refused then 'DISCOUNT_LINES_MISMATCH'
            when c.tax_refused then 'TAX_ALLOCATION_REFUSED'
            when not omnispace_api.ok_id(c.order_number) then 'BAD_ORDER_NUMBER'
            else 'UNMAPPED_STATUS:' || c.status end as reason,
       round((c.gross_c - coalesce(c.line_disc_c, 0)) / 100.0, 2) as net_amount
from omnispace_api.v_line_calc c
left join omnispace_api.status_map m on m.source_status = c.status
where c.disc_refused or c.tax_refused or m.order_status is null or not omnispace_api.ok_id(c.order_number)
union all
select 'returns', x.ri_id::text, x.return_number, coalesce(x.refusal, 'BAD_RETURN_OR_ORDER_NUMBER'),
       round(x.refund_c / 100.0, 2)
from omnispace_api.v_return_calc x
where x.refusal is not null or not omnispace_api.ok_id(x.return_number) or not omnispace_api.ok_id(x.order_number);

create view omnispace_api.v_cost_gaps as
select 'order_lines'::text as entity, c.sale_item_id, c.order_number, c.status, c.quantity,
       coalesce(c.cost_q, 0) as costed_quantity
from omnispace_api.v_line_calc c
where c.unit_cost is null;

create view omnispace_api.v_subtotal_mismatch as
select c.sale_item_id, c.order_number, c.quantity, c.unit_price, c.subtotal
from omnispace_api.v_line_calc c
where c.subtotal <> round(c.quantity * c.unit_price, 2);

-- ---------- the API ----------
create or replace function omnispace_api.meta() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'organization_code',    (select value from omnispace_api.config where key = 'organization_code'),
    'contract_version',     '1.3',
    'adapter_version',      '1.3-rev2',
    'timezone',             'Asia/Manila',
    'currency_code',        (select value from omnispace_api.config where key = 'currency_code'),
    'order_time_precision', 'datetime',
    'tax_basis',            'exclusive',
    'supports', jsonb_build_object('returns', true, 'expenses', false, 'targets', false,
                                   'inventory_history', false, 'channel', true))
$$;

create or replace function omnispace_api.get_page(
  p_entity text, p_updated_since text, p_after_key text default null,
  p_updated_until text default null, p_limit integer default 500
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c_ts constant text := '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$';
  v_view  text;
  v_since timestamptz;
  v_until timestamptz;
  v_data  jsonb := '[]'::jsonb;
  v_count integer := 0;
  v_next  jsonb := null;
  v_last_t text;
  v_last_k text;
  r record;
begin
  v_view := case p_entity
    when 'order_lines'         then 'v_order_lines'
    when 'returns'             then 'v_returns'
    when 'products'            then 'v_products'
    when 'inventory_snapshots' then 'v_inventory_snapshots'
    when 'expenses'            then 'v_expenses'
    when 'targets'             then 'v_targets'
    when 'control_totals'      then 'v_control_totals' end;
  if v_view is null then
    raise exception 'UNKNOWN_ENTITY' using errcode = 'PT400';
  end if;
  if p_updated_since is null or p_updated_since !~ c_ts then
    raise exception 'BAD_UPDATED_SINCE' using errcode = 'PT400';
  end if;
  if p_updated_until is not null and p_updated_until !~ c_ts then
    raise exception 'BAD_UPDATED_UNTIL' using errcode = 'PT400';
  end if;
  if p_after_key is not null and (p_after_key = '' or p_after_key <> btrim(p_after_key) or p_after_key ~ '^\s|\s$'
                                  or length(p_after_key) > 64) then
    raise exception 'BAD_AFTER_KEY' using errcode = 'PT400';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'BAD_LIMIT' using errcode = 'PT400';
  end if;
  begin
    v_since := p_updated_since::timestamptz;
    v_until := coalesce(p_updated_until::timestamptz, date_trunc('milliseconds', now() - interval '60 seconds'));
  exception when others then
    raise exception 'IMPOSSIBLE_DATE' using errcode = 'PT400';
  end;
  -- PostgreSQL accepts hour 24 (rolls to the next day); the contract does not. Round-trip to reject it.
  if omnispace_api.iso(v_since) <> p_updated_since
     or (p_updated_until is not null and omnispace_api.iso(v_until) <> p_updated_until) then
    raise exception 'IMPOSSIBLE_DATE' using errcode = 'PT400';
  end if;
  if v_until < v_since then
    raise exception 'UPDATED_UNTIL_BEFORE_SINCE' using errcode = 'PT400';
  end if;

  for r in execute format(
    'select source_updated_at, record_key, record from omnispace_api.%I
      where source_updated_at <= $3
        and case when $2 is null then source_updated_at >= $1
                 else (source_updated_at, record_key collate "C") > ($1, $2 collate "C") end
      order by source_updated_at, record_key collate "C"
      limit $4 + 1', v_view)
    using v_since, p_after_key, v_until, p_limit
  loop
    if v_count = p_limit then
      v_next := jsonb_build_object('updated_at', v_last_t, 'key', v_last_k);
      exit;
    end if;
    v_data := v_data || jsonb_build_array(r.record);
    v_count := v_count + 1;
    v_last_t := omnispace_api.iso(r.source_updated_at);
    v_last_k := r.record_key;
  end loop;

  return jsonb_build_object(
    'contract_version', '1.3', 'entity', p_entity,
    'generated_at',  omnispace_api.iso(now()),
    'updated_since', omnispace_api.iso(v_since),
    'after_key',     p_after_key,
    'updated_until', omnispace_api.iso(v_until),
    'count', v_count, 'next', v_next, 'data', v_data);
end $$;

-- ---------- access: an internal role that cannot sign in may run meta() and get_page(); no API role gets anything.
-- 030 (omnispace_sync) calls meta() and get_page() as their owner.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'omnispace_reader') then
    create role omnispace_reader nologin;
  end if;
end $$;
revoke all on schema omnispace_api from public, anon, authenticated, service_role;
revoke all on all tables in schema omnispace_api from public, anon, authenticated, service_role;
revoke all on all functions in schema omnispace_api from public, anon, authenticated, service_role;
grant usage on schema omnispace_api to omnispace_reader;
grant execute on function omnispace_api.get_page(text, text, text, text, integer) to omnispace_reader;
grant execute on function omnispace_api.meta() to omnispace_reader;

commit;
