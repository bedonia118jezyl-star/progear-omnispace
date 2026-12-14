-- ProGear v1.3-rev2: acceptance checks (section 4 of the onboarding requirements), after 010, 020, 030 and setup.
-- Run each block on its own, in staging and again in production. Read-only (4.5 rolls back).

-- 4.1 The adapter identifies itself. Expected: PSG, 1.3, 1.3-rev2, Asia/Manila, PHP, datetime, exclusive;
--     supports: returns and channel true; expenses, targets and inventory_history false.
select omnispace_api.meta();

-- 4.2 The sync user. Expected: one row: the sync email, false, 1, 0.
select u.email,
       exists (select 1 from public.staff s where s.auth_user_id = u.id)      as has_staff_record,
       (select count(*) from public.customers c where c.auth_user_id = u.id) as customer_rows,
       (select count(*) from public.sales s join public.customers c on c.id = s.customer_id
         where c.auth_user_id = u.id)                                        as orders_as_customer
from omnispace_sync.allowed_user a join auth.users u on u.id = a.user_id;

-- 4.3 Change tracking. Expected: 8 rows.
select distinct event_object_table as table_name, trigger_name
from information_schema.triggers
where (trigger_name = 'trg_omnispace_updated_at'
       and event_object_table in ('product_variants','purchase_items','sales','sale_items','returns','return_items'))
   or (trigger_name = 'trg_omnispace_set_updated_at' and event_object_table in ('products','purchases'))
order by 1;

-- 4.4 Records held back, and lines without cost. Expected: the first query returns no rows if check 2.5 was clean.
select entity, split_part(reason, ':', 1) || ':' || split_part(reason, ':', 2) as reason,
       count(*) as records, sum(net_amount) as amount
from omnispace_api.v_withheld group by 1, 2 order by 1, 2;

select entity, count(*) as without_cost from omnispace_api.v_cost_gaps group by 1 order by 1;

-- 4.5 The gateway refuses everyone except the sync user. Run each line on its own.
-- Expected error: OmniSpace sync access denied.
begin; set local role authenticated; select omnispace_sync.meta(); rollback;
-- Expected error: permission denied for schema omnispace_sync.
begin; set local role anon; select omnispace_sync.meta(); rollback;
