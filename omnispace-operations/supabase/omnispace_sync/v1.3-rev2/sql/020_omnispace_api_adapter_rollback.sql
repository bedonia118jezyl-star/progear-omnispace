-- =====================================================================
-- Rollback of 020_omnispace_api_adapter.sql, package v1.3-rev2.
-- Run it after 030 is removed (030_omnispace_sync_access_rollback.sql). Removes schema omnispace_api (views,
-- functions, settings tables; it holds no copy of ProGear data) and the internal role omnispace_reader.
-- Changes nothing in public. Safe to run more than once.
-- =====================================================================
begin;
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'omnispace_sync') then
    raise exception 'Remove 030 (omnispace_sync) first: it calls this adapter.';
  end if;
end $$;
drop schema if exists omnispace_api cascade;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'omnispace_reader') then
    execute 'drop owned by omnispace_reader';
    execute 'drop role omnispace_reader';
  end if;
end $$;
commit;
