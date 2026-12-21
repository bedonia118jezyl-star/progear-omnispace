-- ProGear-Staging-v2 only. Do not run in a production database.
begin;
set local lock_timeout='4s';

-- Check the authoritative sale on every progression, including direct RPC calls.
create function public.pg_require_settlement_v1() returns trigger
language plpgsql security definer set search_path='' as $$
declare s public.sales%rowtype;
begin
 select * into strict s from public.sales where id=old.sale_id for share nowait;
 if s.status='Cancelled' or (s.payment_status is distinct from 'Paid' and
    not coalesce((s.payment_method='COD' and s.fulfillment_method='Delivery')
      or (s.payment_method='Cash' and s.fulfillment_method='Click & Collect'),false)) then
   raise exception 'Prepaid orders require successful payment before fulfillment';
 end if;
 return new;
end $$;
revoke all on function public.pg_require_settlement_v1() from public, anon, authenticated;
create trigger pg_require_settlement_v1 before update of status on public.order_fulfillments
for each row when (new.status is distinct from old.status and new.status <> 'Cancelled')
execute function public.pg_require_settlement_v1();

-- Explicit public opt-in. Existing codes stay private.
alter table public.discount_codes add column storefront_public boolean not null default false;
insert into public.discount_codes(code,name,description,discount_type,discount_value,
 max_discount_amount,min_purchase_amount,scope,starts_at,expires_at,is_active,storefront_public)
select c,'Synthetic staging promotion - '||c,'Academic demonstration only',kind,amount,cap,minimum,
 'Order-wide',timestamptz '2026-12-21 00:00 Asia/Manila',timestamptz '2027-01-01 00:00 Asia/Manila',true,true
from (values ('CHRISTMAS10','Percentage',10,300,1000),('HOLIDAY150','Fixed Amount',150,null,2000),
 ('SPORTS500','Fixed Amount',500,null,5000)) v(c,kind,amount,cap,minimum);

create function public.pg_store_vouchers_v1(p_items jsonb,p_fulfillment text,p_payment text,p_address text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare customer bigint; d public.discount_codes%rowtype; q jsonb; reason text; result jsonb:='[]';
begin
 select id into strict customer from public.customers where auth_user_id=auth.uid();
 for d in select * from public.discount_codes where storefront_public and is_active
     and starts_at<=now() and (expires_at is null or expires_at>now()) order by min_purchase_amount,id
 loop
   q:=null; reason:=null;
   begin
     q:=public.customer_checkout_quote(customer,p_items,p_fulfillment,p_payment,p_address,d.code);
   exception when raise_exception then
     reason:=case when sqlerrm='The selected items do not meet the discount requirements'
       then 'Eligible merchandise is below the minimum spend.' else sqlerrm end;
   end;
   result:=result||jsonb_build_array(jsonb_build_object('code',d.code,'kind',d.discount_type,
    'value',d.discount_value,'cap',d.max_discount_amount,'minimum',d.min_purchase_amount,
    'scope',d.scope,'end',d.expires_at,'limit',d.per_customer_usage_limit,'totalLimit',d.total_usage_limit,
    'saving',q->'discount','reason',reason));
 end loop;
 return result;
end $$;
revoke all on function public.pg_store_vouchers_v1(jsonb,text,text,text) from public,anon;
grant execute on function public.pg_store_vouchers_v1(jsonb,text,text,text) to authenticated;

-- Staging's general scheduler is off. Only future storefront attempts are in scope.
create extension if not exists pg_cron;
select cron.schedule('progear-new-checkout-expiry','* * * * *',format($job$
 select public.expire_online_payment(p.id)
 from public.payment_transactions p join public.customer_checkout_attempts a on a.sale_id=p.sale_id
 where a.created_at >= %L::timestamptz and p.status='Pending' and p.expires_at<=now()
 and p.payment_method in ('E-wallet','Card','Bank Transfer','QR Payment','Over-the-Counter')
 order by p.expires_at,p.id limit 100 for update of p skip locked
$job$,clock_timestamp()));
notify pgrst,'reload schema';
commit;
