# OmniSpace v1.3-rev2 production installation and acceptance report

**Date:** 15 December 2026 (Manila)  
**Project:** ProGear PH Sports Center production (`chirlzxkhscwfjhkwqug`, Tokyo region)  
**Package:** OmniSpace v1.3-rev2

## Package verification and backup

- The supplied archive SHA-256 matched the value recorded in the package version manifest. All 13 packaged files matched their listed SHA-256 checksums.
- A local production database dump was created at `C:\Users\aidas\Documents\progear-prod-pre-omnispace.dump` (833,703 bytes). `pg_restore --list` read the archive and listed 1,075 table-of-contents entries. This confirms the archive is readable; a restore drill was not performed. The dump is outside the repository and must not be committed.
- No synthetic sales or seed data were inserted. Migration 013 remains on hold and was not installed.

## Installation

The three exact rev2 package scripts were run in order in the production SQL editor. Each completed with `COMMIT`:

1. `010_progear_change_tracking.sql`
2. `020_omnispace_api_adapter.sql`
3. `030_omnispace_sync_access.sql`

The 010 script installed the package's timestamp tracking for product variants, purchase items, sales, sale items, returns, and return items, while preserving the existing timestamp triggers on products and purchases. The 020 adapter and 030 access gateway were installed as supplied.

## Sync account and Data API access

Before account creation, duplicate checks returned 0 matching rows in both `public.customers` and `auth.users`. The owner created the confirmed Auth user through the Supabase dashboard with Auto Confirm and no metadata. The existing signup trigger created exactly one customer profile for the new account. The resulting profile has no staff row and no sales/orders.

The account was added to `omnispace_sync.allowed_user`. The signup trigger was left unchanged. In Data API settings, automatic exposure of new tables is disabled and saved. `omnispace_sync` is exposed; `omnispace_api` is not exposed. The dashboard showed 3 of 4 schemas exposed overall (`public` and `graphql_public` were already exposed). No customer email or auth identifier is recorded in this report.

## Production preflight and acceptance results

| Check | Actual result | Status |
|---|---|---|
| 2.1 Required tables | All 13 required tables present. | Pass |
| 2.2 Required columns | All 9 required columns present. | Pass |
| 2.3 Observed statuses | Returns: Approved 2, Completed 1. Sales: Completed 18. | Pass |
| 2.4 Adapter schemas | `omnispace_api` and `omnispace_sync` were absent before installation; both were created by the supplied scripts. | Pass |
| 2.5 Discount reconciliation | No mismatched sale/order discount rows. | Pass |
| 2.6 Signup trigger | `on_auth_user_customer_profile_sync` calls `sync_customer_auth_profile`; unchanged. | Pass |
| 4.1 Metadata | `supports`: channel and returns true; targets, expenses, inventory_history false. timezone `Asia/Manila`; tax basis `exclusive`; currency `PHP`; adapter `1.3-rev2`; contract `1.3`; organization `PSG`; order time precision `datetime`. | Pass; matches package contract. |
| 4.2 Sync-user profile | One allowlisted Auth user; no staff record; one customer profile; zero orders as customer. | Pass |
| 4.3 Timestamp triggers | Eight expected table/trigger pairs found: `trg_omnispace_updated_at` on product_variants, purchase_items, returns, return_items, sale_items, sales; existing `trg_omnispace_set_updated_at` on products and purchases. | Pass |
| 4.4a Withheld records | Query returned 0 rows. | Pass; none withheld. |
| 4.4b Cost gaps | Query returned 0 rows. | Pass; none without cost. |
| 4.5 Authenticated role denial | `OmniSpace sync access denied` (SQL Editor session has no OmniSpace sync-user sign-in). | Pass; access denied. |
| 4.5 Anonymous role denial | `permission denied for schema omnispace_sync`. | Pass; access denied. |
| 4.6 Exposed schemas | `omnispace_sync` exposed and `omnispace_api` not exposed; automatic exposure disabled. | Pass |

## History and remaining handoff items

The configured OmniSpace history scope remains verified sales from 20 December 2025 onward. Super Admin's response says the initial load includes 18 completed sales, PHP 10,941.82, and that the exact first-load date will be confirmed separately. No historical data was generated or loaded as part of this installation.

Production installation and acceptance checks are complete. Before the initial sync, obtain Super Admin's confirmation of the exact load date and provide sync credentials only using the password-manager share in their onboarding pack; never send the password by email or chat. Keep the local backup secure and outside Git.
