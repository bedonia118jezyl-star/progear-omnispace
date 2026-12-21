-- Staging only: removes only this synthetic batch. No original review or decision is removed.
-- Refuses rollback if a non-batch human moderation event was recorded on any seeded review.
begin;
do $$
declare batch constant text:='STG-HISTORICAL-REVIEWS-20261221-01';
begin
 if current_user<>'postgres' or (select count(*) from public.sales where order_number like 'PG-OPS-SALE-%')<>36410
 or exists(select from pg_namespace where nspname in ('omnispace_api','omnispace_sync')) then raise exception 'Not approved staging baseline'; end if;
 if exists(select from public.review_decisions e join public.product_reviews r on r.id=e.review_id where r.synthetic_batch=batch and e.synthetic_batch is distinct from batch) then
  raise exception 'Batch contains subsequent real moderation. Preserve it and arrange a separately approved reconciliation.';
 end if;
 delete from public.review_decisions where synthetic_batch=batch;
 delete from public.product_reviews where synthetic_batch=batch;
end $$;
commit;
