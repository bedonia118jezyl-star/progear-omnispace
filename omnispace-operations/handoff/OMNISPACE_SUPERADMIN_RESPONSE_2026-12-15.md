# OmniSpace Super Admin response and remaining actions

**Updated:** 15 December 2026
**Status:** Rev2 package verified and recorded in the repo. Staging validation and sync setup remain pending.

## Package received and verified

- The attached `progear-v1.3-rev2.zip` matches the copy received from OmniSpace. Archive SHA-256: `676F176A1ACC83F071ACE3F64D18FA326E8D33D51D8C55C23121F95C57BE67CA`.
- The complete package is stored at `supabase/omnispace_sync/v1.3-rev2/` with its SQL scripts, rollback scripts, preflight and acceptance checks, install guide, versions, test report, and supplied test output.
- All 13 files listed in `VERSIONS.md` match their SHA-256 values. The package versions and hashes are in `supabase/omnispace_sync/v1.3-rev2/VERSIONS.md`.
- The supplied test report says 140/140 checks passed and 21/21 deliberate faults were caught. Those are OmniSpace's reported test results; we did not independently rerun them because the ZIP does not contain the fixture directories referenced by its test runner.
- The older loose `010 v2` and edited `020` drafts remain beside this README only as superseded local files. Do not run them; use only the `v1.3-rev2/` package.

## Repo schema reconciliation completed

- Added the Dec 14 schema-only snapshot at `handoff/progear_latest_schema.sql`.
- Snapshot SHA-256: `C2450EF068828FA5480CE4DDB50B939F678C347639A9E127E82CA772CA112B90`.
- Added migration `supabase/migrations/20261215001_restore_omnispace_updated_at_triggers.sql` and its rollback. These reproduce the exported `omnispace_set_updated_at()` function and its seven triggers, including the required triggers on `products` and `purchases`.
- The schema export already contains those definitions. The migration documents them in the repo; it has **not** been run against production.

## Admin clarifications

- Preserve `sync_customer_auth_profile` and its trigger exactly as they are. On staging, before creating the sync user, verify both `public.customers` and `auth.users` have zero rows for the chosen sync email. Create through Supabase Authentication with Auto Confirm and no metadata; then add it to `omnispace_sync.allowed_user`, expose only `omnispace_sync`, and run acceptance check 4.2.
- Sales channels are `Online` and `Walk-in`. Expenses, operating profit, and target-versus-actual reporting are not tracked. Stock is current stock, with daily snapshots starting at go-live.
- Rollback order: remove the user from `omnispace_sync.allowed_user`; remove `omnispace_sync` from exposed Data API schemas; roll back 030, then 020, then 010. The sync Auth user may then be deleted; its customer row remains with `auth_user_id` cleared.
- The first OmniSpace load is the 18 completed sales from 20 December 2025 onward. Empty months are reported as zero. Confirm the exact load date before the first load.
- Do not load or use `seed_progear_36_months.sql`. The Super Admin reports that it is defective, would generate test orders in the live database, and would trigger irreversible loyalty point credits. No generated orders were inserted.

## Remaining actions

1. Create or select a separate `progear-staging` project and restore the verified Dec 14 schema-only snapshot.
2. Run package preflight checks 2.1-2.6, setup steps 1-6, and acceptance checks 4.1-4.6 in staging. Retain outputs and exact package versions.
3. Before creating the staging sync user, confirm the duplicate-email checks both return zero. Keep the existing signup/profile function and trigger unchanged.
4. Resolve any staging failures before considering production installation. Do not create the sync user or install 010/020/030 in production before staging passes.
5. Confirm the production start date with OmniSpace before the first load. Do not load estimated or test sales.
