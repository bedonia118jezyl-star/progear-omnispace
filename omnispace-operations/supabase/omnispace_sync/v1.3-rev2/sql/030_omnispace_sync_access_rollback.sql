-- =====================================================================
-- Rollback of 030_omnispace_sync_access.sql, package v1.3-rev2.
-- BEFORE running it: Project Settings -> Data API -> Exposed schemas, remove omnispace_sync, keep the others, save.
-- Removes schema omnispace_sync (the gateway and its allow-list). Does not delete the sync user from
-- Authentication -> Users; delete it there if OmniSpace is being switched off for good. Safe to run more than once.
-- =====================================================================
begin;
drop schema if exists omnispace_sync cascade;
commit;
