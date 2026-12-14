# Production read-only preflight and deployment gate

**Date:** 15 December 2026 (Manila)
**Project:** ProGear PH Sports Center (`chirlzxkhscwfjhkwqug`, production; Tokyo region)
**Package considered:** OmniSpace v1.3-rev2

All production database checks in this note were read-only. No production migration, sync user, allowlist, exposed-schema, or business-data changes were made. The one Data API hardening setting change is recorded below.

## Preflight results

| Check | Observed result | Status |
|---|---|---|
| 2.1 Required tables | All 13 required tables are present. | Pass |
| 2.2 Required columns | All 9 required columns are present. | Pass |
| 2.3 Status values | Returns: Approved 2, Completed 1. Sales: Completed 18. | Pass; adapter supports the observed statuses. |
| 2.4 Adapter schemas | Neither `omnispace_api` nor `omnispace_sync` exists in production. | Pass; package is not installed. |
| 2.5 Discount reconciliation | No mismatched sale/order discount rows returned. | Pass |
| 2.6 Signup trigger | `on_auth_user_customer_profile_sync` calls `sync_customer_auth_profile`. | Pass; leave unchanged. |

## Deployment gate

The Supabase dashboard reports that this production project is on the Free plan, which does not include built-in database backups. No production backup was taken as part of these read-only checks. Before the first production mutation, arrange and verify a restorable backup (for example, a local logical dump kept outside the repository), including confirming its file integrity. Do not put the dump or database credentials in Git.

The required staging-first validation is complete: the exact v1.3-rev2 package was installed in staging, and acceptance checks 4.1-4.6 passed. Production installation and sync-user setup remain pending the verified backup and a deliberate change window. Production Data API review found `Automatically expose new tables` enabled and 0 of 53 current tables exposed. The automatic-exposure setting was turned off and saved; current table exposure remains 0 of 53.

No synthetic sales or seed data were added. The approved OmniSpace history scope remains verified sales from 20 December 2025 onward; the package does not create historical records.