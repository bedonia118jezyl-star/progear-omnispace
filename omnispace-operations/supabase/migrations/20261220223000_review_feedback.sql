-- ProGear-Staging-v2 only. Managerial reviews. Run as one transaction.
begin;
set local lock_timeout='4s';
create table public.review_decisions (
  id bigint generated always as identity primary key,
  review_id bigint not null,
  moderator_id bigint not null,
  moderator_name text not null,
  action text not null check(action in ('Approved','Rejected','Pending','Reply')),
  reason text,
  reply text,
  version_at timestamptz not null,
  acted_at timestamptz not null default clock_timestamp()
);
-- Keep the decision record if the author deletes the review. Never copy customer text.
alter table public.review_decisions enable row level security;
revoke all on public.review_decisions from public,anon,authenticated,service_role;
create index review_decisions_review on public.review_decisions(review_id,id desc);

create function public.pg_feedback_actor() returns bigint
language plpgsql stable security definer set search_path='' as $$
declare actor bigint;
begin
 select id into strict actor from public.staff
 where auth_user_id=auth.uid() and role in ('Admin','Manager')
 and is_active and access_status='active' and provisioning_status='active'
 and (employment_start_date is null or employment_start_date <= (now() at time zone 'Asia/Manila')::date)
 and (employment_end_date is null or employment_end_date >= (now() at time zone 'Asia/Manila')::date)
 and auth.jwt()->>'aal'='aal2'
 and (access_revoked_before is null or to_timestamp((auth.jwt()->>'iat')::bigint)>access_revoked_before);
 return actor;
exception when no_data_found or too_many_rows then
 raise exception 'Active Admin or Manager access with MFA required.' using errcode='42501';
end $$;
revoke all on function public.pg_feedback_actor() from public,anon,authenticated,service_role;

-- Existing customer edits continue to reset the review to Pending.
-- No privileged service status update may skip the staff decision workflow.
create function public.pg_feedback_guard() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.status in ('Approved','Rejected') and new.status is distinct from old.status then
   if current_user <> (select pg_get_userbyid(proowner) from pg_proc where oid='public.pg_feedback_act(bigint,timestamptz,text,text)'::regprocedure)
      or current_setting('progear.feedback_id',true) is distinct from new.id::text then
     raise exception 'Use Reviews & Feedback for moderation.' using errcode='42501';
   end if;
 end if;
 return new;
end $$;
revoke all on function public.pg_feedback_guard() from public,anon,authenticated,service_role;

create function public.pg_feedback_act(target bigint, expected timestamptz, decision text, note text default null)
returns void language plpgsql security definer set search_path='' as $$
declare actor bigint:=public.pg_feedback_actor(); r public.product_reviews%rowtype;
begin
 select * into r from public.product_reviews where id=target for update;
 if not found or r.updated_at is distinct from expected then raise exception 'Review changed. Refresh before continuing.'; end if;
 note:=nullif(regexp_replace(note,'^[[:space:]]+|[[:space:]]+$','','g'),'');
 if decision is null or decision not in ('Approved','Rejected','Pending','Reply') or decision=r.status then raise exception 'Invalid decision.'; end if;
 if decision='Rejected' and (note is null or note not in ('Spam or advertising','Threats or abusive content','Personal information','Unrelated content','Fraudulent content')) then
   raise exception 'Choose a policy violation. Negative feedback is allowed.';
 end if;
 if decision='Reply' and (r.status<>'Approved' or note is null or length(note)>1500) then raise exception 'A reply requires an approved review and 1–1500 characters.'; end if;
 perform set_config('progear.feedback_id',target::text,true);
 update public.product_reviews set status=case when decision='Reply' then r.status else decision end
 where id=target returning * into r;
 perform set_config('progear.feedback_id','',true);
 insert into public.review_decisions(review_id,moderator_id,moderator_name,action,reason,reply,version_at)
 select target,actor,full_name,decision,case when decision='Rejected' then note end,
 case when decision='Reply' then note end,r.updated_at from public.staff where id=actor;
end $$;
create trigger zz_feedback_guard before update on public.product_reviews for each row execute function public.pg_feedback_guard();
revoke all on function public.pg_feedback_act(bigint,timestamptz,text,text) from public,anon,authenticated,service_role;
grant execute on function public.pg_feedback_act(bigint,timestamptz,text,text) to authenticated;

create function public.pg_feedback_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.pg_feedback_actor();
 return (select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id desc),'[]'::jsonb) from (
 select r.id,r.product_id,r.rating,r.review_text,r.status,r.created_at,r.updated_at,
 p.name,p.slug,p.image_url,d.name department,
 coalesce(nullif(split_part(trim(c.full_name),' ',1),''),'Customer') as customer,
 s.order_number,s.order_date,s.status as sale_status,i.id as line_id,v.sku,
 coalesce(s.status='Completed' and v.product_id=r.product_id,false) verified,
 (select coalesce(jsonb_agg(jsonb_build_object('action',e.action,'moderator',e.moderator_name,
 'staff',e.moderator_id,'at',e.acted_at,'reason',e.reason,'reply',e.reply) order by e.id desc),'[]'::jsonb)
 from public.review_decisions e where e.review_id=r.id) history
 from public.product_reviews r join public.products p on p.id=r.product_id
 left join public.departments d on d.id=p.department_id join public.customers c on c.id=r.customer_id
 left join public.sale_items i on i.id=r.sale_item_id
 left join public.product_variants v on v.id=i.variant_id
 left join public.sales s on s.id=i.sale_id and s.customer_id=r.customer_id
 ) q);
end $$;
revoke all on function public.pg_feedback_list() from public,anon,authenticated,service_role;
grant execute on function public.pg_feedback_list() to authenticated;
create or replace function public.pg_review_catalog_v1(item bigint default null) returns jsonb language sql stable security definer set search_path='' as $$
 with entries as (select r.id,r.product_id,r.rating,r.review_text,r.created_at,
 (select e.reply from public.review_decisions e where e.review_id=r.id and e.action='Reply' and e.version_at=r.updated_at order by e.id desc limit 1) as management_reply,
 exists(select from public.sale_items i join public.sales s on s.id=i.sale_id join public.product_variants v on v.id=i.variant_id where i.id=r.sale_item_id and s.customer_id=r.customer_id and s.status='Completed' and v.product_id=r.product_id) verified
 from public.product_reviews r where r.status='Approved' and (item is null or r.product_id=item)),
 totals as (select product_id,round(avg(rating),2) mean,count(*) n from entries group by product_id)
 select case when item is null then coalesce((select jsonb_object_agg(product_id,jsonb_build_object('mean',mean,'n',n)) from totals),'{}'::jsonb)
 else coalesce((select jsonb_agg(to_jsonb(e) order by created_at desc,id desc) from entries e),'[]'::jsonb) end
$$;
notify pgrst,'reload schema';
commit;
