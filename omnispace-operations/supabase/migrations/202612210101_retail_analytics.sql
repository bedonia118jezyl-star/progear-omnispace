-- Staging-v2 only. No writes to operational tables.
begin;
create function public.pg_retail_report(section text, since date, until_day date, grain text, filters jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path='' set timezone='Asia/Manila' set statement_timeout='8s' set jit=off as $body$
declare
 actor text;
 admin_access boolean;
 result jsonb;

begin
 select role into strict actor from public.staff
 where auth_user_id=auth.uid() and is_active and access_status='active' and provisioning_status='active'
 and (employment_start_date is null or employment_start_date<=current_date)
 and (employment_end_date is null or employment_end_date>=current_date)
 and auth.jwt()->>'aal'='aal2'
 and (access_revoked_before is null or to_timestamp((auth.jwt()->>'iat')::bigint)>access_revoked_before);
 admin_access:=actor in ('Admin','Manager');
 if not coalesce(admin_access or (actor='Sales Staff' and section in ('Sales','Products','Returns','Customers'))
 or (actor='Inventory Staff' and section in ('Inventory','Purchasing')),false) then
 raise exception 'Report access denied' using errcode='42501'; end if;
 if grain is null or grain not in ('day','week','month','quarter','year') or until_day is null or until_day>current_date or since>until_day
 or since<date '1900-01-01' or jsonb_typeof(filters)<>'object' then raise exception 'Invalid reporting range or filters'; end if;
 if since is null then
 case section
 when 'Reviews' then select min(created_at)::date into since from public.product_reviews;
 when 'Inventory' then select min(created_at)::date into since from public.inventory_movements;
 when 'Purchasing' then select min(purchase_date)::date into since from public.purchases;
 when 'Returns' then select least((select min(return_date)::date from public.returns),(select min(processed_at)::date from public.refund_transactions)) into since;
 else select min(order_date)::date into since from public.sales;
 end case;
 since:=coalesce(since,until_day);
 end if;
 if section in ('Sales','Finance','Products','Customers') then
 with orders as materialized (
 select s.id,s.customer_id,s.order_date::date as day,s.status,s.sales_channel channel,s.subtotal gross,s.discount,s.tax_amount,s.delivery_fee
 from public.sales s where s.order_date>=since and s.order_date<until_day+1
 and s.payment_status in ('Paid','Refunded') and s.status<>'Cancelled'
 and (filters->>'Channel' is null or s.sales_channel=filters->>'Channel')
 and (filters->>'Status' is null or s.status=filters->>'Status')
 ), lines as materialized (
 select i.*,o.discount=sum(i.discount_amount) over(partition by i.sale_id)
 and o.gross=sum(i.subtotal) over(partition by i.sale_id) covered
 from orders o join public.sale_items i on i.sale_id=o.id
 ), costs as (
 select l.sale_item_id,sum(l.quantity) qty,sum(l.quantity*l.unit_cost) cost
 from public.sale_item_cost_layers l join lines i on i.id=l.sale_item_id where admin_access and section<>'Customers' group by 1
 ), returned as (
 select ri.sale_item_id,sum(ri.quantity) qty,sum(coalesce(x.cost,0)) restored
 from public.return_items ri join public.returns r on r.id=ri.return_id and r.status='Completed'
 left join (select a.return_item_id,sum(a.quantity*l.unit_cost) cost from public.return_item_cost_layer_restorations a
 join public.sale_item_cost_layers l on l.id=a.sale_item_cost_layer_id where admin_access group by 1) x on x.return_item_id=ri.id group by 1
 ), facts as materialized (
 select i.sale_id,i.variant_id,i.quantity,coalesce(r.qty,0) returned,
 case when i.covered then i.subtotal-i.discount_amount end merchandise,
 case when coalesce(r.qty,0)=0 then 0 when i.covered and r.qty<=i.quantity then round((i.subtotal-i.discount_amount)*r.qty/nullif(i.quantity,0),2) end allowance,
 case when c.qty=i.quantity then c.cost end cost,
 case when c.qty=i.quantity and coalesce(r.restored,0)<=c.cost then coalesce(r.restored,0) end restored
 from lines i left join costs c on c.sale_item_id=i.id left join returned r on r.sale_item_id=i.id
 ), items as (
 select sale_id,sum(quantity) units,sum(returned) returned,
 case when count(allowance)=count(*) then sum(allowance) end allowance,
 case when count(cost)=count(*) then sum(cost) end cost,
 case when count(restored)=count(*) then sum(restored) end restored from facts group by 1
 ), ledger as materialized (
 select o.*,i.units,i.returned,i.allowance,i.cost,i.restored,o.gross-o.discount-i.allowance net,
 coalesce(pay.amount,0) collected,coalesce(pay.refunds,0) refunded
 from orders o left join items i on i.sale_id=o.id
 left join (select p.sale_id,sum(p.amount) filter(where p.status='Successful') amount,sum(r.amount) refunds
 from public.payment_transactions p left join (select payment_transaction_id,sum(amount) amount from public.refund_transactions where status='Successful' group by 1) r on r.payment_transaction_id=p.id group by 1) pay on pay.sale_id=o.id
 ), periods as (
 select case when grouping(status)=0 then 'Status' when grouping(channel)=0 then 'Channels' when grouping(bucket)=0 then 'Trend' else 'Overview' end kind,
 coalesce(status,channel,bucket::text,'Total') label,count(*) orders,count(*) filter(where status='Completed') completed,
 sum(units) units,sum(returned) returned,sum(gross) gross,sum(discount) discounts,sum(gross-discount) before_returns,
 case when count(net)=count(*) then sum(allowance) end returns_value,
 case when count(net)=count(*) then sum(net) end net_sales,
 case when count(net)=count(*) then round(avg(net),2) end aov,
 sum(tax_amount) tax,sum(delivery_fee) delivery,sum(collected) collections,sum(refunded) order_refunds,
 case when count(cost)=count(*) then sum(cost) end cogs,
 case when count(cost)=count(*) then sum(gross-discount-cost) end gross_profit,
 case when count(restored)=count(*) then sum(restored) end restored,
 case when count(restored)=count(*) then sum(cost-restored) end net_cogs,
 case when count(net-cost+restored)=count(*) then sum(net-cost+restored) end adjusted_profit,
 case when count(net-cost+restored)=count(*) and sum(net)>0 then round(100*sum(net-cost+restored)/sum(net),2) end margin,
 count(*) filter(where returned>0) orders_with_returns,
 round(100.0*count(*) filter(where returned>0)/nullif(count(*),0),2) return_rate
 from (select *,date_trunc(grain,day::timestamp)::date bucket from ledger) q
 where section in ('Sales','Finance') group by grouping sets ((),(channel),(status),(bucket)) having count(*)>0
 ), catalog as (
 select f.*,p.id,p.name,p.image_url,p.slug,d.name department,b.name brand,v.sku
 from facts f join public.product_variants v on v.id=f.variant_id join public.products p on p.id=v.product_id
 left join public.departments d on d.id=p.department_id left join public.brands b on b.id=p.brand_id
 where section='Products' and (filters->>'Department' is null or d.name=filters->>'Department')
 and (filters->>'Brand' is null or b.name=filters->>'Brand')
 and (filters->>'Product' is null or p.id::text=filters->>'Product')
 and (filters->>'Activity' is null or exists(select 1 from public.product_activities pa join public.activities a on a.id=pa.activity_id where pa.product_id=p.id and a.name=filters->>'Activity'))
 ), product_rows as materialized (
 select id,name,image_url,slug,department,brand,sku,sum(quantity) quantity,sum(returned) returned,
 case when count(merchandise)=count(*) then sum(merchandise) end merchandise,
 case when count(allowance)=count(*) then sum(allowance) end allowance,
 case when count(cost)=count(*) then sum(cost) end cost,
 case when count(restored)=count(*) then sum(restored) end restored
 from catalog group by 1,2,3,4,5,6,7
 ), rankings as (
 select kind,label,pid id,max(case when pid is not null then image_url end) image_url,max(case when pid is not null then slug end) slug,
 sum(quantity) units,sum(returned) returned,sum(quantity-returned) net_units,
 case when count(merchandise-allowance)=count(*) then sum(merchandise-allowance) end net_sales,
 case when count(merchandise-allowance-cost+restored)=count(*) then sum(merchandise-allowance-cost+restored) end adjusted_profit
 from product_rows c cross join lateral (
 values ('Products',c.name,c.id),('Departments',c.department,null),('Brands',c.brand,null),('Variants',c.sku,null),('Overview','Total',null)
 union all select 'Activities',a.name,null from public.product_activities pa join public.activities a on a.id=pa.activity_id where pa.product_id=c.id and (filters->>'Activity' is null or a.name=filters->>'Activity')
 ) g(kind,label,pid) group by 1,2,3
 ), previous_buyers as (
 select distinct customer_id from public.sales where section='Customers' and customer_id is not null and order_date<since and payment_status in ('Paid','Refunded') and status<>'Cancelled'
 ), buyers as (
 select customer_id,count(*) n,case when count(net)=count(*) then sum(net) end spend,
 customer_id in (select customer_id from previous_buyers) prior
 from ledger l where section='Customers' and customer_id is not null group by 1
 ), audience as (
 select kind,label,count(*) buyers,count(*) filter(where not prior) new_buyers,count(*) filter(where prior) returning_buyers,
 sum(n) orders,round(avg(n),2) frequency,round(100.0*count(*) filter(where n>1)/count(*),2) repeat_rate,
 case when count(spend)=count(*) then sum(spend) end net_sales,case when count(spend)=count(*) then round(sum(spend)/sum(n),2) end aov
 from buyers cross join lateral (values ('Overview','Identified buyers'),('Spending',case when spend is null then 'Unknown' when spend<1000 then 'Under 1,000' when spend<5000 then '1,000 – 4,999.99' else '5,000+' end)) g(kind,label) group by 1,2
 ), output as (
 select kind,to_jsonb(p)-'kind' obj from periods p
 union all select kind,to_jsonb(r)-'kind' from rankings r
 union all select kind,to_jsonb(a)-'kind' from audience a
 union all select 'Channels',jsonb_build_object('label',channel,'buyers',count(distinct customer_id),'orders',count(*),'net_sales',case when count(net)=count(*) then sum(net) end)
 from ledger where section='Customers' and customer_id is not null group by channel
 union all select 'Processed refunds',jsonb_build_object('label',date_trunc(grain,r.processed_at)::date,'refunds',sum(r.amount))
 from public.refund_transactions r left join public.payment_transactions p on p.id=r.payment_transaction_id left join public.sales s on s.id=p.sale_id
 where section in ('Sales','Finance') and r.status='Successful' and r.processed_at>=since and r.processed_at<until_day+1
 and (filters->>'Channel' is null or s.sales_channel=filters->>'Channel') and (filters->>'Status' is null or s.status=filters->>'Status') group by date_trunc(grain,r.processed_at)::date
 )
 select jsonb_object_agg(kind,rows) into result from (select kind,jsonb_agg(case when admin_access then obj else obj-array['cogs','gross_profit','restored','net_cogs','adjusted_profit','margin'] end order by obj->>'label') rows from output group by kind) q;
 elsif section='Inventory' then
 with layers as (
 select variant_id,location_id,sum(quantity_remaining) qty,sum(quantity_remaining*unit_cost) cost,
 sum(quantity_remaining) filter(where received_at::date<=current_date-90) aged from public.inventory_cost_layers group by 1,2
 ), balances as (
 select coalesce(s.variant_id,c.variant_id) variant_id,l.name,coalesce(s.quantity_on_hand,0) hand,coalesce(s.quantity_reserved,0) reserved,
 case when coalesce(s.quantity_on_hand,0)=coalesce(c.qty,0) then coalesce(c.cost,0) end valuation,coalesce(c.aged,0) aged
 from public.inventory_stock s full join layers c using(variant_id,location_id) join public.inventory_locations l on l.id=coalesce(s.location_id,c.location_id)
 where (filters->>'Location' is null or l.name=filters->>'Location') and (s.variant_id is not null or c.qty>0)
 ), stock as (
 select case when grouping(name)=1 then 'Overview' else 'Locations' end kind,coalesce(name,'Current stock') label,
 sum(hand) on_hand,sum(reserved) reserved,sum(hand-reserved) available,count(*) filter(where hand<=reserved) out_of_stock,
 count(*) filter(where hand-reserved between 1 and 5) low_stock,count(*) filter(where hand-reserved>5) healthy,
 case when admin_access and count(valuation)=count(*) then sum(valuation) end valuation,sum(aged) aged_units
 from balances group by grouping sets((),(name)) having count(*)>0
 ), movement as (
 select case when grouping(movement_type)=1 then 'Trend' else 'Movement types' end kind,
 coalesce(movement_type,bucket::text) label,sum(greatest(quantity_change,0)) inbound,sum(greatest(-quantity_change,0)) outbound,sum(quantity_change) change
 from (select m.*,date_trunc(grain,m.created_at)::date bucket from public.inventory_movements m left join public.inventory_locations l on l.id=m.location_id
 where m.created_at>=since and m.created_at<until_day+1 and (filters->>'Location' is null or l.name=filters->>'Location')) q
 group by grouping sets((bucket),(movement_type))
 )
 select jsonb_build_object('Overview',(select jsonb_agg(to_jsonb(s)-'kind'-case when admin_access then 'unused' else 'valuation' end) from stock s where kind='Overview'),
 'Locations',(select jsonb_agg(to_jsonb(s)-'kind'-case when admin_access then 'unused' else 'valuation' end) from stock s where kind='Locations'),
 'Stock aging',(select jsonb_agg(to_jsonb(a)) from (select case when received_at is null then 'Unknown' when current_date-received_at::date<30 then '0–29 days' when current_date-received_at::date<90 then '30–89 days' else '90+ days' end label,sum(quantity_remaining) units from public.inventory_cost_layers c join public.inventory_locations l on l.id=c.location_id where quantity_remaining>0 and (filters->>'Location' is null or l.name=filters->>'Location') group by 1) a),
 'Trend',(select jsonb_agg(to_jsonb(m)-'kind' order by label) from movement m where kind='Trend'),
 'Movement types',(select jsonb_agg(to_jsonb(m)-'kind') from movement m where kind='Movement types')) into result;
 elsif section='Purchasing' then
 with po as (
 select p.id,p.purchase_number,p.purchase_date::date placed,p.status,s.name supplier,
 i.ordered,i.value,r.received,r.actual,r.first_receipt,r.last_receipt
 from public.purchases p left join public.suppliers s on s.id=p.supplier_id
 left join (select purchase_id,sum(quantity) ordered,sum(quantity*unit_cost) value from public.purchase_items group by 1) i on i.purchase_id=p.id
 left join (select h.purchase_id,sum(x.quantity_received) received,sum(x.quantity_received*x.unit_cost) actual,min(h.received_at)::date first_receipt,max(h.received_at)::date last_receipt from public.purchase_receipts h join public.purchase_receipt_items x on x.receipt_id=h.id group by 1) r on r.purchase_id=p.id
 where p.purchase_date>=since and p.purchase_date<until_day+1 and (filters->>'Supplier' is null or s.name=filters->>'Supplier') and (filters->>'Status' is null or p.status=filters->>'Status')
 ), summary as (
 select kind,label,count(*) purchase_orders,count(*) filter(where status in ('Submitted','Partially Received')) outstanding,
 count(*) filter(where status='Partially Received') partial,sum(ordered) ordered,sum(coalesce(received,0)) received,
 sum(value) order_value,sum(coalesce(actual,0)) receipt_cost,round(avg(first_receipt-placed),2) lead_days
 from po cross join lateral(values ('Overview','Purchase orders'),('Suppliers',supplier),('Status',status),('Trend',date_trunc(grain,placed::timestamp)::date::text)) g(kind,label) group by 1,2
 )
 select jsonb_object_agg(kind,rows) into result from (select kind,jsonb_agg(to_jsonb(s)-'kind' order by label) rows from summary s group by kind
 union all select 'Purchase history',jsonb_agg(jsonb_build_object('label',purchase_number,'supplier',supplier,'status',status,'ordered',ordered,'received',coalesce(received,0),'placed',placed,'first_receipt',first_receipt,'last_receipt',last_receipt,'receipt_cost',coalesce(actual,0)) order by placed desc) from po) q;
 elsif section='Returns' then
 with requests as (
 select r.id,r.status,coalesce(r.return_reason,'Uncategorized') reason,r.return_date::date as day
 from public.returns r where r.return_date>=since and r.return_date<until_day+1 and (filters->>'Status' is null or r.status=filters->>'Status')
 ), counts as (
 select kind,label,count(distinct r.id) requests,sum(i.quantity) requested_units,
 coalesce(sum(i.quantity) filter(where r.status='Completed'),0) returned,
 coalesce(sum(x.qty) filter(where r.status='Completed'),0) restored_units
 from requests r left join public.return_items i on i.return_id=r.id left join public.sale_items si on si.id=i.sale_item_id
 left join public.product_variants v on v.id=si.variant_id left join public.products p on p.id=v.product_id left join public.departments d on d.id=p.department_id
 left join (select return_item_id,sum(quantity) qty from public.return_item_cost_layer_restorations group by 1) x on x.return_item_id=i.id
 left join public.return_receipt_items rr on rr.return_item_id=i.id
 left join lateral(select string_agg(distinct rd.disposition_type,', ' order by rd.disposition_type) disposition from public.return_inspections ins join public.return_dispositions rd on rd.inspection_id=ins.id where ins.receipt_item_id=rr.id) di on true
 cross join lateral(values ('Overview','Returns'),('Trend',date_trunc(grain,r.day::timestamp)::date::text),('Reasons',r.reason),('Status',r.status),('Products',p.name),('Departments',d.name),('Disposition',coalesce(di.disposition,'Unrecorded'))) g(kind,label) group by 1,2
 ), out_rows as (
 select kind,to_jsonb(c)-'kind' obj from counts c union all
 select 'Processed refunds',jsonb_build_object('label',date_trunc(grain,f.processed_at)::date,'refunds',sum(f.amount))
 from public.refund_transactions f join public.returns r on r.id=f.return_id where f.status='Successful' and f.processed_at>=since and f.processed_at<until_day+1 and (filters->>'Status' is null or r.status=filters->>'Status') group by date_trunc(grain,f.processed_at)::date
 )
 select jsonb_object_agg(kind,rows) into result from (select kind,jsonb_agg(obj order by obj->>'label') rows from out_rows group by kind) q;
 elsif section='Reviews' then
 with feedback as (
 select kind,label,count(*) reviews,count(*) filter(where r.status='Pending') pending,count(*) filter(where r.status='Rejected') rejected,
 count(*) filter(where r.status='Approved') approved,round(avg(r.rating) filter(where r.status='Approved'),2) rating
 from public.product_reviews r join public.products p on p.id=r.product_id join public.departments d on d.id=p.department_id
 cross join lateral(values ('Overview','Reviews'),('Trend',date_trunc(grain,r.created_at)::date::text),('Departments',d.name),('Products',p.name),('Stars',r.rating::text)) g(kind,label)
 where r.created_at>=since and r.created_at<until_day+1 and (kind<>'Stars' or r.status='Approved')
 and (filters->>'Department' is null or d.name=filters->>'Department') group by 1,2
 )
 select jsonb_object_agg(kind,rows) into result from (select kind,jsonb_agg(to_jsonb(f)-'kind' order by label) rows from feedback f group by kind) q;
 else raise exception 'Invalid section'; end if;
 return jsonb_build_object('start',since,'finish',until_day,'tables',coalesce(result,'{}'));
exception when no_data_found or too_many_rows then raise exception 'Active staff MFA required' using errcode='42501';
end $body$;
revoke all on function public.pg_retail_report(text,date,date,text,jsonb) from public,anon,service_role,authenticated;
grant execute on function public.pg_retail_report(text,date,date,text,jsonb) to authenticated;
commit;
