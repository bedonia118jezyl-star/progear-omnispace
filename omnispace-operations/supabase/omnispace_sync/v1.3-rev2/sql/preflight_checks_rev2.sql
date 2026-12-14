-- ProGear v1.3-rev2: pre-flight checks (section 2 of the onboarding requirements). Read-only.
-- Run each block on its own in the Supabase SQL Editor of the project you are about to change.

-- 2.1 The tables OmniSpace reads exist. Expected: 13 rows.
select table_name from information_schema.tables
where table_schema = 'public'
  and table_name in ('products','product_variants','purchases','purchase_items','sales','sale_items',
                     'returns','return_items','staff','customers','inventory_cost_layers',
                     'sale_item_cost_layers','departments')
order by 1;

-- 2.2 The columns the adapter reads exist. Expected: 9 rows.
select table_name, column_name from information_schema.columns
where table_schema = 'public' and (table_name, column_name) in (
  ('sales','sales_channel'),('sales','delivery_fee'),('sales','tax_amount'),('sales','discount'),
  ('sale_items','discount_amount'),('returns','approved_at'),('returns','return_reason'),
  ('staff','auth_user_id'),('customers','auth_user_id'))
order by 1, 2;

-- 2.3 Statuses in use.
select 'sales' as source, status, count(*) from public.sales group by status
union all
select 'returns', status, count(*) from public.returns group by status
order by 1, 2;

-- 2.4 Nothing from OmniSpace is installed yet. Expected: no rows.
select nspname from pg_namespace where nspname in ('omnispace_api','omnispace_sync');

-- 2.5 Every order's line discounts add up. Expected: no rows.
select s.order_number, s.discount as order_discount, sum(si.discount_amount) as line_discounts
from public.sales s join public.sale_items si on si.sale_id = s.id
group by s.id, s.order_number, s.discount
having sum(si.discount_amount) <> s.discount
    or bool_or(si.discount_amount < 0 or si.discount_amount > si.quantity * si.unit_price);

-- 2.6 The sign-up trigger on sign-in accounts. Expected: the customer-profile trigger calling sync_customer_auth_profile.
select tgname, tgfoid::regproc as function_name from pg_trigger
where tgrelid = 'auth.users'::regclass and not tgisinternal;
