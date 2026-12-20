-- ProGear-Staging-v2 only. Existing purchase validation trigger and unique key remain in force.
begin;
set local lock_timeout = '3s';
create or replace function public.pg_review_guard_v1() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' or new.rating is distinct from old.rating or new.review_text is distinct from old.review_text then
  new.review_text:=regexp_replace(new.review_text,'^[[:space:]]+|[[:space:]]+$','','g');
  if coalesce(length(new.review_text),0) not between 1 and 2000 then raise exception 'Write a review of 1 to 2000 characters.' using errcode='22023'; end if;
  new.status:='Pending';
 end if;
 new.updated_at:=clock_timestamp(); return new;
end $$;
revoke all on function public.pg_review_guard_v1() from public,anon,authenticated;
create or replace trigger pg_review_guard_v1 before insert or update on public.product_reviews for each row execute function public.pg_review_guard_v1();
-- Public responses never include sale, identity or customer keys.
create or replace function public.pg_review_catalog_v1(item bigint default null) returns jsonb language sql stable security definer set search_path='' as $$
 with entries as (select r.id,r.product_id,r.rating,r.review_text,r.created_at,
 exists(select from public.sale_items i join public.sales s on s.id=i.sale_id join public.product_variants v on v.id=i.variant_id where i.id=r.sale_item_id and s.customer_id=r.customer_id and s.status='Completed' and v.product_id=r.product_id) verified
 from public.product_reviews r where r.status='Approved' and (item is null or r.product_id=item)),
 totals as (select product_id,round(avg(rating),2) mean,count(*) n from entries group by product_id)
 select case when item is null then coalesce((select jsonb_object_agg(product_id,jsonb_build_object('mean',mean,'n',n)) from totals),'{}'::jsonb)
 else coalesce((select jsonb_agg(to_jsonb(e) order by created_at desc,id desc) from entries e),'[]'::jsonb) end
$$;
revoke all on function public.pg_review_catalog_v1(bigint) from public,anon,authenticated;
grant execute on function public.pg_review_catalog_v1(bigint) to anon,authenticated;
create or replace function public.pg_review_mine_v1() returns jsonb language sql stable security definer set search_path='' as $$
 with me as (select id from public.customers where auth_user_id=auth.uid() and not exists(select from public.staff where auth_user_id=auth.uid())),
 bought as (select v.product_id,max(i.id) sale_item_id from me join public.sales s on s.customer_id=me.id join public.sale_items i on i.sale_id=s.id join public.product_variants v on v.id=i.variant_id where s.status='Completed' group by v.product_id),
 mine as (select r.id,r.product_id,r.rating,r.review_text,r.status,r.created_at from public.product_reviews r join me on me.id=r.customer_id),
 items as (select product_id from bought union select product_id from mine)
 select coalesce(jsonb_agg(jsonb_build_object('product_id',p.id,'name',p.name,'eligible',b.sale_item_id is not null,'review',to_jsonb(m)) order by m.created_at desc nulls last,p.name),'[]'::jsonb) from items a join public.products p on p.id=a.product_id left join bought b on b.product_id=a.product_id left join mine m on m.product_id=a.product_id
$$;
revoke all on function public.pg_review_mine_v1() from public,anon,authenticated;
grant execute on function public.pg_review_mine_v1() to authenticated;
create or replace function public.pg_review_write_v1(action text,item bigint,review_id bigint default null,stars integer default null,body text default null) returns void language plpgsql security definer set search_path='' as $$
declare owner_id bigint; purchase bigint;
begin
 select id into strict owner_id from public.customers where auth_user_id=auth.uid() and not exists(select from public.staff where auth_user_id=auth.uid());
 if action='delete' then
  delete from public.product_reviews where customer_id=owner_id and product_id=item and id=review_id;
  if not found then raise exception 'Review not found.'; end if; return;
 end if;
 if stars is null or stars not between 1 and 5 then raise exception 'Select one to five stars.'; end if;
 select i.id into purchase from public.sales s join public.sale_items i on i.sale_id=s.id join public.product_variants v on v.id=i.variant_id where s.customer_id=owner_id and s.status='Completed' and v.product_id=item order by i.id desc limit 1;
 if purchase is null then raise exception 'A completed purchase is required.'; end if;
 if action='create' and review_id is null then
  insert into public.product_reviews(customer_id,product_id,sale_item_id,rating,review_text,status) values(owner_id,item,purchase,stars,body,'Pending');
 elsif action='edit' then
  update public.product_reviews set rating=stars,review_text=body,status='Pending',sale_item_id=purchase where id=review_id and customer_id=owner_id and product_id=item;
  if not found then raise exception 'Review not found.'; end if;
 else raise exception 'Invalid review operation.'; end if;
exception when no_data_found then raise exception 'Customer sign-in required.' using errcode='42501';
end $$;
revoke all on function public.pg_review_write_v1(text,bigint,bigint,integer,text) from public,anon,authenticated;
grant execute on function public.pg_review_write_v1(text,bigint,bigint,integer,text) to authenticated;
-- Keep service-side moderation and existing FastAPI service access. No raw customer or sale identifiers via Data API.
revoke select,insert,update,delete on public.product_reviews from authenticated,anon;
notify pgrst,'reload schema';commit;
