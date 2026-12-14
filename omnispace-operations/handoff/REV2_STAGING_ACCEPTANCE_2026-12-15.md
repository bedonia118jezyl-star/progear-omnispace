# OmniSpace v1.3-rev2 staging installation and acceptance results

**Date:** 15 December 2026 (Manila)
**Project:** `ProGear-Staging` (`corcfscscbttapyppyjy`, Supabase Free/Nano, `eu-west-1`)
**Schema:** Dec 14 schema-only export (`progear_latest_schema.sql`)
**Package:** v1.3-rev2; archive SHA-256 `676F176A1ACC83F071ACE3F64D18FA326E8D33D51D8C55C23121F95C57BE67CA`; all 13 file hashes matched `VERSIONS.md`.

All installation and acceptance activity below took place in staging. **Production was not changed.** No seed data or synthetic sales were inserted.

## Installation

The exact checked package files were run in order in the staging SQL Editor:

| File | Result |
|---|---|
| `010_progear_change_tracking.sql` | Committed successfully. Added the six `updated_at` columns, six change-tracking triggers and two indexes. No business data rows existed to backfill. |
| `020_omnispace_api_adapter.sql` | Committed successfully. Adapter functions and views were created. Notices about absent prior adapter objects were expected on a clean staging restore. |
| `030_omnispace_sync_access.sql` | Committed successfully. `omnispace_sync` gateway and allowlist were created. |

## Account setup and Data API

Before creating the user, the requested read-only duplicate check returned `customers_count = 0`, `auth_users_count = 0` for the dedicated staging email. The owner created the staging Auth user with Auto Confirm and no metadata. The existing signup trigger was left unchanged; it created exactly one customer profile. No staff profile was created. The account's email and Auth UID are omitted here to avoid publishing account identifiers in the repository.

The user was added to `omnispace_sync.allowed_user`. The staging Data API now exposes `graphql_public`, `public`, and `omnispace_sync`. `omnispace_api` remains unexposed. The exposed-schema selector was visually checked after saving; it showed `3 of 4 schemas exposed` with the expected three selected. Screenshot evidence was captured during the browser session; this report does not embed a separate screenshot file. After the initial acceptance review, `Automatically expose new tables` was turned off in staging and saved. This reduces unintended exposure of tables added later; the configured exposed schemas remain unchanged.

## Acceptance checks

The SQL below was run on staging after installation/setup. 4.1, 4.3 and 4.4 follow `acceptance_checks_rev2.sql`. The sync-user row below is the 4.2 check against the installed allowlist and live staging Auth/customer/staff/sales rows. 4.5 was run separately for each role as instructed.

| Check | Actual result | Status |
|---|---|---|
| 4.1 Adapter metadata | `supports`: channel `true`, returns `true`, targets `false`, expenses `false`, inventory_history `false`; timezone `Asia/Manila`; tax basis `exclusive`; currency `PHP`; adapter version `1.3-rev2`; contract version `1.3`; organization code `PSG`; order time precision `datetime`. | Pass; matches the agreed contract. |
| 4.2 Sync user | Dedicated staging user; `has_staff_record = false`; `customer_rows = 1`; `orders_as_customer = 0`; `is_allowlisted = true`. | Pass; no existing customer was matched and no orders were present. |
| 4.3 Change tracking | 8 trigger rows found: `product_variants`, `purchase_items`, `sales`, `sale_items`, `returns`, `return_items` use `trg_omnispace_updated_at`; `products` and `purchases` retain `trg_omnispace_set_updated_at`. | Pass. |
| 4.4 Withheld records | `omnispace_api.v_withheld`: success, no rows. `omnispace_api.v_cost_gaps`: success, no rows. | Pass for this empty staging dataset; it does not validate business records. |
| 4.5 Authenticated role denial | `ERROR 42501: OmniSpace sync access denied`; hint requests sign-in as OmniSpace sync user. | Pass; SQL Editor role simulation has no authenticated sync-user JWT. |
| 4.5 Anonymous role denial | `ERROR 42501: permission denied for schema omnispace_sync`. | Pass. |
| 4.6 Exposed-schema evidence | Saved Data API settings showed 3 of 4 schemas exposed; `graphql_public`, `public`, `omnispace_sync` selected; `omnispace_api` unselected. | Pass; screenshot captured in the setup session, but not archived as a repo image. |

The staging Auth account and access grant are staging-only. The account has no customer orders. If disabling the integration, follow the package's prescribed order: remove its allowlist entry, remove `omnispace_sync` from exposed schemas, then run the 030, 020 and 010 rollbacks in order.

## Remaining limits

- The staging database was restored from a schema-only export, so these checks do not establish production row counts, status mappings or sync payload correctness on actual sales.
- The separate package test report states 140/140 checks passed and 21 deliberate faults were caught against its local fixture dataset. That test suite was not rerun here; its fixtures are not part of this staging database.
- The onboarding acceptance SQL file contains checks 4.1-4.5; 4.6 is defined by the onboarding document as a screenshot. The settings were visually captured in the browser session, but the screenshot is not included as a downloadable repo artifact in this report.
- Do not install the package in production until staging review is complete, the owner confirms the staging outcomes, and a production backup/change window is agreed.
