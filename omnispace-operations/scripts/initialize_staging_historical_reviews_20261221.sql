-- RUN ONLY on ProGear-Staging-v2 wdhtqcsfprttjfidvyzq, as database owner.
-- For rehearsal replace final COMMIT; with ROLLBACK; (result row is emitted before it).
-- No Auth impersonation, grants/roles changes, operational writes, or trigger disabling.
begin isolation level repeatable read;
set local timezone='Asia/Manila';
set local lock_timeout='5s';
set local statement_timeout='100s';
do $$
begin
 if current_user <> 'postgres' or current_user <> (select pg_get_userbyid(proowner) from pg_proc where oid='public.pg_feedback_act(bigint,timestamptz,text,text)'::regprocedure)
 or (select count(*) from public.sales where order_number like 'PG-OPS-SALE-%') <> 36410
 or exists(select from pg_namespace where nspname in ('omnispace_api','omnispace_sync'))
 or not exists(select from pg_trigger where tgrelid='public.product_reviews'::regclass and tgname='zz_feedback_guard' and tgenabled='O')
 then raise exception 'Not the approved staging historical baseline or moderation guard unavailable'; end if;
end $$;
alter table public.product_reviews add column if not exists synthetic_batch text;
alter table public.review_decisions add column if not exists synthetic_batch text;
-- Only the already-privileged database owner can write batch provenance. Existing RLS/grants are unchanged.
-- Do not initialize if the observed empty review baseline changed; reruns of the same batch are a no-op.
do $$
begin
 if not exists(select from public.product_reviews where synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01')
 and (exists(select from public.product_reviews) or exists(select from public.review_decisions))
 then raise exception 'Review baseline changed: take a new snapshot before initialization'; end if;
end $$;
create function pg_temp.hr_hash(seed text) returns bigint language sql immutable as $$
 select ('x'||substr(md5(seed),1,8))::bit(32)::bigint
$$;
-- Independent read-only fingerprints include all pertinent operational tables, excluding reviews.
create function pg_temp.hr_fingerprint() returns jsonb language plpgsql as $$
declare t record; n bigint; h text; out_json jsonb:='{}';
begin
 for t in select tablename from pg_tables where schemaname='public' and
 (tablename ~ '^(sale|payment|refund|return|order_fulfillment|fulfillment|inventory|purchase|supplier|cost|fifo|customer|staff)' and tablename not like '%review%')
 order by tablename loop
  execute format($fmt$select count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'' order by md5(to_jsonb(x)::text)),'')) from public.%I x$fmt$,t.tablename) into n,h;
  out_json:=out_json||jsonb_build_object(t.tablename,jsonb_build_object('rows',n,'hash',h));
 end loop;
 return out_json;
end $$;
create temp table hr_before on commit drop as select pg_temp.hr_fingerprint() operations,
 (select count(*) from public.product_reviews where synthetic_batch is null) genuine,
 (select count(*) from public.review_decisions where synthetic_batch is null) genuine_decisions;
-- Fully completed, paid historical purchases. Exclude all returns conservatively,
-- all anonymous or Auth-linked customers, and test/ongoing orders. POS completion is sale time.
create temp table hr_all on commit drop as
select s.customer_id,v.product_id,i.id sale_item_id,s.order_number,s.order_date,
 greatest(s.order_date, f.completed_at) eligible_at,
 p.name product_name,d.name department,v.size,v.color,v.material,
 count(*) over(partition by s.customer_id,v.product_id) pair_purchases
from public.sales s join public.customers c on c.id=s.customer_id
 join public.sale_items i on i.sale_id=s.id join public.product_variants v on v.id=i.variant_id
 join public.products p on p.id=v.product_id join public.departments d on d.id=p.department_id
 left join public.order_fulfillments f on f.sale_id=s.id
where s.order_number like 'PG-OPS-SALE-%' and s.status='Completed' and s.payment_status='Paid'
 and c.auth_user_id is null
 and (s.sales_channel='Walk-in' or (s.sales_channel='Online' and f.status='Completed' and f.completed_at is not null))
 and greatest(s.order_date,f.completed_at) < timestamptz '2026-12-01 00:00:00+08'
 and not exists(select from public.returns r where r.sale_id=s.id)
 and not exists(select from public.product_reviews r where r.customer_id=s.customer_id and r.product_id=v.product_id and r.synthetic_batch is null);
-- Select one actual historical purchase per pair; weight by frequency and preserve a varied product distribution.
create temp table hr_plan on commit drop as
with pairs as (
 select distinct on(customer_id,product_id) * from hr_all
 where eligible_at < timestamptz '2026-11-25 00:00:00+08'
 order by customer_id,product_id,pg_temp.hr_hash('purchase:'||sale_item_id)
), chosen as (
 select *,customer_id||':'||product_id as k from pairs
 where not exists(select from public.product_reviews where synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01')
 order by -ln((pg_temp.hr_hash('sample:'||customer_id||':'||product_id)+1)/4294967297.0)/sqrt(pair_purchases::numeric),customer_id,product_id
 limit 1600
), seeded as (
 select *,
 case when pg_temp.hr_hash('stars:'||k)%100<52 then 5 when pg_temp.hr_hash('stars:'||k)%100<80 then 4 when pg_temp.hr_hash('stars:'||k)%100<92 then 3 when pg_temp.hr_hash('stars:'||k)%100<97 then 2 else 1 end rating,
 case when pg_temp.hr_hash('moderation:'||k)%100<92 then 'Approved' when pg_temp.hr_hash('moderation:'||k)%100<97 then 'Pending' else 'Rejected' end desired_status,
 least(eligible_at + make_interval(days=>2+(pg_temp.hr_hash('delay:'||k)%greatest(1,least(33,floor(extract(epoch from (timestamptz '2026-11-27 00:00:00+08'-eligible_at))/86400)::int-2)))::int,mins=>(pg_temp.hr_hash('minute:'||k)%720)::int),timestamptz '2026-11-27 00:00:00+08') review_at,
 case department
 when 'Sports Equipment' then array['handling','ease of use','feel in use','practicality','value']
 when 'Sports Apparel' then array['fit','comfort','material feel','size choice','ease of movement']
 when 'Sports Footwear' then array['fit','comfort','feel underfoot','traction','size choice']
 when 'Fitness & Training' then array['ease of use','comfort in use','handling','practicality','training routine']
 when 'Balls & Games Accessories' then array['handling','feel in use','ease of play','practicality','value']
 when 'Protective Gear' then array['fit','comfort','ease of adjustment','material feel','practicality']
 when 'Sports Bags & Accessories' then array['ease of carrying','size choice','material feel','practicality','value']
 else array['portability','ease of use','material feel','practicality','value'] end topics
 from chosen
), details as (
 select *,topics[1+(pg_temp.hr_hash('topic:'||k)%5)::int] topic,
 case when pg_temp.hr_hash('context:'||k)%3=0 and nullif(size,'') is not null then ' ('||size||')' when pg_temp.hr_hash('context:'||k)%3=1 and nullif(color,'') is not null then ' ('||color||')' else '' end variant_context,
 review_at+make_interval(hours=>3+(pg_temp.hr_hash('moderate-delay:'||k)%24)::int) moderated_at
 from seeded
), words as (
 select *,
 (array['I chose the ','I ordered the ','I went with the ','Tried the ','My purchase was the ','I picked up the ','For practice I got the ','I bought the '])[1+(pg_temp.hr_hash('open:'||k)%8)::int] opener,
 case rating
 when 5 then (array['I particularly liked the %s.','The %s worked very well for me.','Very happy with the %s after trying it.','The %s was exactly what I needed.','No issues with the %s in my routine.','The %s was better than I expected.','Really pleased with the %s.','The %s felt right for my needs.'])[1+(pg_temp.hr_hash('opinion:'||k)%8)::int]
 when 4 then (array['The %s was good, though it took a little getting used to.','I liked the %s overall but would compare options next time.','The %s was mostly what I expected.','Happy with the %s; there is some room for improvement.','The %s suited most of my needs.','Good %s for my usual routine, not quite perfect.','The %s was fine once I got used to it.','Generally satisfied with the %s.'])[1+(pg_temp.hr_hash('opinion:'||k)%8)::int]
 when 3 then (array['The %s was acceptable but not a standout.','Mixed feelings about the %s.','The %s was okay for occasional use.','I expected a bit more from the %s.','The %s was neither great nor especially bad.','The %s worked for some of what I needed.','The %s was average for me.','The %s could be better for my routine.'])[1+(pg_temp.hr_hash('opinion:'||k)%8)::int]
 when 2 then (array['The %s did not suit me very well.','Disappointed with the %s for my particular use.','The %s was less satisfactory than I had hoped.','I struggled with the %s and would consider another option.','The %s was not right for my needs.','I was not satisfied with the %s.','The %s did not work well in my routine.','I found the %s frustrating.'])[1+(pg_temp.hr_hash('opinion:'||k)%8)::int]
 else (array['The %s was a poor match for what I needed.','Very disappointed with the %s.','The %s made this a purchase I would not repeat.','I had a very unsatisfactory experience with the %s.','The %s fell far short of my expectations.','The %s was not suitable for my intended use at all.','I was unhappy with the %s.','The %s did not meet my needs.'])[1+(pg_temp.hr_hash('opinion:'||k)%8)::int] end opinion,
 case when rating>=4 then (array['Sulit for my own use.','Would consider it again.','It has been useful in my routine.','A good choice for me.','Glad I tried this option.','Okay sa regular practice ko.','I would still check the other options.','Decent value for my needs.'])[1+(pg_temp.hr_hash('close:'||k)%8)::int]
 when rating=3 then (array['Worth comparing with other options.','Sakto lang for me.','I would check the alternatives before buying again.','It depends on what you need.','I have no strong preference either way.','Some things worked for me, others did not.','I would not rush to buy a second one.','Could be a better match for someone else.'])[1+(pg_temp.hr_hash('close:'||k)%8)::int]
 else (array['I would compare other options before buying again.','Hindi siya bagay sa needs ko.','I would choose a different option next time.','I hope there are better options for this use.','I would not recommend it for my particular routine.','Would be helpful to compare the options more clearly.','This was not good value for me.','I would have preferred a different choice.'])[1+(pg_temp.hr_hash('close:'||k)%8)::int] end ending
 from details
)
select *,opener||product_name||variant_context||'. '||format(opinion,topic)||
 case when pg_temp.hr_hash('length:'||k)%100<26 then '' else ' '||ending end||
 case when desired_status='Rejected' then ' Unrelated to the item: please promote my unrelated business on this review page.' else '' end review_text,
 desired_status='Approved' and (pg_temp.hr_hash('reply:'||k)%100 < case when rating<=2 then 43 when rating=3 then 22 when rating=4 then 13 else 10 end) wants_reply,
 moderated_at+make_interval(hours=>2+(pg_temp.hr_hash('reply-delay:'||k)%20)::int) reply_at
from words;
-- A duplicate body is avoided without injecting identifiers into customer-facing text.
-- If a collision occurs, add the actual variant descriptor where present.
update hr_plan h set review_text=review_text||' For reference, I selected '||concat_ws(' / ',nullif(size,''),nullif(color,''),nullif(material,''))||'.'
where (select count(*) from hr_plan q where q.review_text=h.review_text)>1 and nullif(concat_ws('',size,color,material),'') is not null;
with dup as (select k,row_number() over(partition by review_text order by k) rn from hr_plan)
update hr_plan h set review_text=review_text||case when rating>=4 then
 (array[' I am pleased with my choice.',' I am glad I went with this one.',' I liked using it overall.',' I would keep this option in mind.'])[least(4,dup.rn::int-1)]
 when rating=3 then (array[' I would compare it with similar choices.',' Just an average experience for me.',' I am still undecided about buying again.',' I have mixed feelings overall.'])[least(4,dup.rn::int-1)]
 else (array[' I expected a better match.',' It was not the right choice for me.',' I would pick another next time.',' I found it disappointing overall.'])[least(4,dup.rn::int-1)] end
from dup where dup.k=h.k and dup.rn>1;
do $$
declare a record; new_id bigint; version_time timestamptz; mod_id bigint; reply_id bigint;
 batch constant text:='STG-HISTORICAL-REVIEWS-20261221-01'; reply_body text;
begin
 if not exists(select from hr_plan) then return; end if;
 if (select count(*) from hr_plan)<>1600 then raise exception 'Insufficient eligible population'; end if;
 for a in select * from hr_plan order by review_at,customer_id,product_id loop
  insert into public.product_reviews(customer_id,product_id,sale_item_id,rating,review_text,status,created_at,synthetic_batch)
  values(a.customer_id,a.product_id,a.sale_item_id,a.rating,a.review_text,'Pending',a.review_at,batch)
  returning id,updated_at into new_id,version_time;
  if a.desired_status<>'Pending' then
   -- Historical profiles are role/period references, NOT authenticated actors.
   -- Authoritative real administrator workflow unchanged; no identities/claims spoofed.
   select id into mod_id from public.staff where role='Manager' and auth_user_id is null
    and employment_start_date<=a.moderated_at::date and coalesce(employment_end_date,'infinity'::date)>=a.moderated_at::date
    order by pg_temp.hr_hash('manager:'||a.k||':'||id) limit 1;
   if mod_id is null then raise exception 'No suitable historical Manager employment period'; end if;
   -- Privileged, transaction-bound use of the existing guard; paired with explicit audit event.
   perform set_config('progear.feedback_id',new_id::text,true);
   update public.product_reviews set status=a.desired_status where id=new_id and synthetic_batch=batch returning updated_at into version_time;
   perform set_config('progear.feedback_id','',true);
   insert into public.review_decisions(review_id,moderator_id,moderator_name,action,reason,version_at,acted_at,synthetic_batch)
   values(new_id,mod_id,'Synthetic initialization (historical Manager profile)',a.desired_status,
    case when a.desired_status='Rejected' then 'Spam or advertising' end,version_time,a.moderated_at,batch);
   if a.wants_reply then
    select id into reply_id from public.staff where role='Manager' and auth_user_id is null
     and employment_start_date<=a.reply_at::date and coalesce(employment_end_date,'infinity'::date)>=a.reply_at::date
     order by pg_temp.hr_hash('reply-manager:'||a.k||':'||id) limit 1;
    if reply_id is null then raise exception 'No suitable historical Manager reply period'; end if;
    reply_body:=case when a.rating<=2 then
      (array['Thank you for explaining your experience with %s. The feedback about %s is useful when comparing choices.','We appreciate the candid feedback on %s. We are sorry the %s was not a good match for your needs.','Thank you for raising this concern about %s. Your observations on %s are helpful to shoppers weighing their options.','We appreciate you sharing what did not work for you with %s. Feedback about %s matters.'])[1+(pg_temp.hr_hash('reply-text:'||a.k)%4)::int]
     when a.rating=3 then
      (array['Thank you for sharing your balanced experience with %s. Your comments about %s are helpful.','We appreciate the specific feedback about %s, especially your perspective on %s.','Thank you for taking the time to review %s. The observations on %s are valuable to other shoppers.','We appreciate your review of %s and your honest thoughts about %s.'])[1+(pg_temp.hr_hash('reply-text:'||a.k)%4)::int]
     else
      (array['Thank you for reviewing %s. We are glad the %s suited your needs.','We appreciate your feedback about %s, especially regarding %s.','Thank you for sharing your experience with %s. Your comments on %s may help others choose.','We are glad you found %s useful. Thank you for noting the %s.'])[1+(pg_temp.hr_hash('reply-text:'||a.k)%4)::int] end;
    insert into public.review_decisions(review_id,moderator_id,moderator_name,action,reply,version_at,acted_at,synthetic_batch)
    values(new_id,reply_id,'Synthetic initialization (historical Manager profile)','Reply',format(reply_body,a.product_name,a.topic),version_time,a.reply_at,batch);
   end if;
  end if;
 end loop;
end $$;
-- Maintain existing public/managerial RPC access controls; only add provenance keys.
create or replace function public.pg_review_catalog_v1(item bigint default null) returns jsonb language sql stable security definer set search_path='' as $$
 with entries as (select r.id,r.product_id,r.rating,r.review_text,r.created_at,r.synthetic_batch,
 (select e.reply from public.review_decisions e where e.review_id=r.id and e.action='Reply' and e.version_at=r.updated_at order by e.id desc limit 1) as management_reply,
 coalesce((select e.synthetic_batch is not null from public.review_decisions e where e.review_id=r.id and e.action='Reply' and e.version_at=r.updated_at order by e.id desc limit 1),false) as management_reply_synthetic,
 exists(select from public.sale_items i join public.sales s on s.id=i.sale_id join public.product_variants v on v.id=i.variant_id where i.id=r.sale_item_id and s.customer_id=r.customer_id and s.status='Completed' and v.product_id=r.product_id) verified
 from public.product_reviews r where r.status='Approved' and (item is null or r.product_id=item)),
 totals as (select product_id,round(avg(rating),2) mean,count(*) n,count(*) filter(where synthetic_batch is not null) synthetic_n from entries group by product_id)
 select case when item is null then coalesce((select jsonb_object_agg(product_id,jsonb_build_object('mean',mean,'n',n,'synthetic_n',synthetic_n)) from totals),'{}'::jsonb)
 else coalesce((select jsonb_agg(to_jsonb(e) order by created_at desc,id desc) from entries e),'[]'::jsonb) end
$$;
create or replace function public.pg_feedback_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.pg_feedback_actor();
 return (select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id desc),'[]'::jsonb) from (
 select r.id,r.product_id,r.rating,r.review_text,r.status,r.created_at,r.updated_at,r.synthetic_batch,
 p.name,p.slug,p.image_url,d.name department,
 coalesce(nullif(split_part(trim(c.full_name),' ',1),''),'Customer') as customer,
 s.order_number,s.order_date,s.status as sale_status,i.id as line_id,v.sku,
 coalesce(s.status='Completed' and v.product_id=r.product_id,false) verified,
 (select coalesce(jsonb_agg(jsonb_build_object('action',e.action,'moderator',e.moderator_name,
 'staff',e.moderator_id,'at',e.acted_at,'reason',e.reason,'reply',e.reply,'synthetic_batch',e.synthetic_batch) order by e.id desc),'[]'::jsonb)
 from public.review_decisions e where e.review_id=r.id) history
 from public.product_reviews r join public.products p on p.id=r.product_id
 left join public.departments d on d.id=p.department_id join public.customers c on c.id=r.customer_id
 left join public.sale_items i on i.id=r.sale_item_id
 left join public.product_variants v on v.id=i.variant_id
 left join public.sales s on s.id=i.sale_id and s.customer_id=r.customer_id
 ) q);
end $$;
-- Verify all retained reviews and event chronology against actual references and the unchanged operational fingerprint.
create temp table hr_integrity on commit drop as with rr as (select * from public.product_reviews where synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01'), ee as (select * from public.review_decisions where synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01')
select
 (select count(*) from rr) n,
 (select count(*) from rr r where not exists(select from hr_all a where a.sale_item_id=r.sale_item_id and a.customer_id=r.customer_id and a.product_id=r.product_id and r.created_at>a.eligible_at)) invalid_purchase,
 (select count(*) from rr where rating not between 1 and 5 or status not in ('Approved','Pending','Rejected') or created_at>=timestamptz '2026-12-01 00:00:00+08' or created_at>now()) invalid_review,
 (select count(*) from ee e left join rr r on r.id=e.review_id left join public.staff st on st.id=e.moderator_id where r.id is null or e.acted_at<r.created_at or e.acted_at>=timestamptz '2026-12-01 00:00:00+08' or st.id is null or st.auth_user_id is not null or st.role<>'Manager' or st.employment_start_date>e.acted_at::date or coalesce(st.employment_end_date,'infinity'::date)<e.acted_at::date or e.moderator_name<>'Synthetic initialization (historical Manager profile)' or (e.action='Reply' and not exists(select from ee a where a.review_id=e.review_id and a.action='Approved' and a.acted_at<e.acted_at))) invalid_event,
 (select count(*) from rr r where r.status in ('Approved','Rejected') and not exists(select from ee e where e.review_id=r.id and e.action=r.status and (r.status<>'Rejected' or e.reason is not null))) missing_decision,
 (select count(*) from (select customer_id,product_id from public.product_reviews group by 1,2 having count(*)>1) a) duplicate_pairs,
 (select operations=pg_temp.hr_fingerprint() and genuine=(select count(*) from public.product_reviews where synthetic_batch is null) and genuine_decisions=(select count(*) from public.review_decisions where synthetic_batch is null) from hr_before) operations_unchanged;
do $$
begin
 if exists(select from hr_integrity where n<>1600 or invalid_purchase<>0 or invalid_review<>0 or invalid_event<>0 or missing_decision<>0 or duplicate_pairs<>0 or not operations_unchanged) then raise exception 'Historical review acceptance failed'; end if;
 if (select count(distinct department) from hr_plan) not in (0,8) then raise exception 'Missing department coverage'; end if;
 if (select count(*) from public.product_reviews where synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01' and status='Approved' and rating<=2)<50 then raise exception 'Negative feedback moderation bias check failed'; end if;
end $$;
notify pgrst,'reload schema';
select jsonb_build_object(
 'batch','STG-HISTORICAL-REVIEWS-20261221-01',
 'eligible_combinations',(select count(distinct (customer_id,product_id)) from hr_all),
 'candidate_combinations',(select count(distinct (customer_id,product_id)) from hr_all where eligible_at<timestamptz '2026-11-25 00:00:00+08'),
 'proposed_new',(select count(*) from hr_plan),
 'integrity',(select to_jsonb(i) from hr_integrity i),
 'status_rating',(select jsonb_agg(to_jsonb(x) order by status,rating) from (select status,rating,count(*) n from public.product_reviews where synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01' group by 1,2) x),
 'approved_average',(select round(avg(rating),4) from public.product_reviews where status='Approved' and synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01'),
 'unique_review_texts',(select count(distinct review_text) from public.product_reviews where synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01'),
 'replies',(select count(*) from public.review_decisions where action='Reply' and synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01'),
 'departments',(select jsonb_agg(to_jsonb(x) order by department) from (select d.name department,count(*) reviews,count(distinct p.id) products from public.product_reviews r join public.products p on p.id=r.product_id join public.departments d on d.id=p.department_id where r.synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01' group by 1) x),
 'years',(select jsonb_agg(to_jsonb(x) order by year) from (select extract(year from created_at)::int year,count(*) n from public.product_reviews where synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01' group by 1) x),
 'product_coverage',(select count(distinct product_id) from public.product_reviews where synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01'),
 'customers',(select count(distinct customer_id) from public.product_reviews where synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01'),
 'date_span',(select jsonb_build_array(min(created_at),max(created_at)) from public.product_reviews where synthetic_batch='STG-HISTORICAL-REVIEWS-20261221-01'),
 'public_count',(select sum((value->>'n')::int) from jsonb_each(public.pg_review_catalog_v1())),
 'public_synthetic_count',(select sum((value->>'synthetic_n')::int) from jsonb_each(public.pg_review_catalog_v1())),
 'snapshot',(select jsonb_build_object('original_genuine_reviews',genuine,'original_genuine_decisions',genuine_decisions,'operations',operations) from hr_before)
) acceptance;
commit;
