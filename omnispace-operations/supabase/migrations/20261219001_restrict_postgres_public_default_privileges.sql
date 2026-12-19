-- Migration 70: deny client defaults for future public objects created by postgres.
-- Prepared from read-only catalog evidence for ProGear-Staging-v2.
-- Scope: future application objects created by the postgres migration role in public.
-- Existing object ACLs are unchanged. service_role and owner privileges are preserved.
-- Sequence defaults are revoked too because current explicit migrations revoke them.
--
-- Deliberately does NOT alter supabase_admin defaults: hosted postgres is not a member
-- of supabase_admin, that platform role cannot log in, and those defaults may be used
-- by Supabase-managed services. A supported platform procedure/decision is required.
-- The global function REVOKE prevents implicit PUBLIC EXECUTE in every schema for
-- future functions created by postgres. Applications must explicitly grant intended calls.
-- Data API must remain disabled on hosted staging until exposure is reviewed.

BEGIN;

DO $guard$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Run this migration as postgres; current_user is %', current_user;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'public') THEN
    RAISE EXCEPTION 'Required application schema public is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    RAISE EXCEPTION 'Expected Supabase API roles are missing';
  END IF;
END
$guard$;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

COMMIT;
