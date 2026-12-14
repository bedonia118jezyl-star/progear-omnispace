# ProGear Sports PH: OmniSpace script package v1.3-rev2

Rebuilt 15 Dec 2026 by OmniSpace for ProGear's live schema export of 14 Dec 2026
(`schema_export_20261214_updated.sql`, SHA-256 `c2450ef0...2b90`). Tested only on a local PostgreSQL 16 copy of that
export with fictional data. No real database was read or changed. Checksums and test results are in `VERSIONS.md`.

## Files

| File | What it does | Changes ProGear tables? |
|---|---|---|
| `sql/preflight_checks_rev2.sql` | Read-only checks 2.1 to 2.6 from the onboarding requirements | No |
| `sql/010_progear_change_tracking.sql` | Adds `updated_at` and trigger `trg_omnispace_updated_at` to product_variants, purchase_items, sales, sale_items, returns and return_items, fills `updated_at` from existing dates, adds two indexes. Uses ProGear's own function `omnispace_set_updated_at()`. Stops, changing nothing, if that function or ProGear's `trg_omnispace_set_updated_at` on products or purchases is missing. | Yes: 6 columns, 6 triggers, 2 indexes. No existing data changes. |
| `sql/020_omnispace_api_adapter.sql` | Read-only adapter in schema `omnispace_api`, plus internal role `omnispace_reader` (cannot sign in) | No |
| `sql/030_omnispace_sync_access.sql` | Gateway in schema `omnispace_sync`; only allow-listed users can call it. Unchanged since v1.3. | No |
| `sql/acceptance_checks_rev2.sql` | Checks 4.1 to 4.5 from the onboarding requirements | No (4.5 rolls back) |
| `sql/030_omnispace_sync_access_rollback.sql` | Removes the gateway | No |
| `sql/020_omnispace_api_adapter_rollback.sql` | Removes the adapter and `omnispace_reader`; refuses while 030 is installed | No |
| `sql/010_progear_change_tracking_rollback.sql` | Removes what 010 added; keeps products.updated_at, purchases.updated_at and ProGear's own triggers; refuses while 020 or 030 is installed | Yes: removes the 6 columns, triggers and indexes |
| `tests/run_rev2_tests.py`, `tests/TEST_OUTPUT_rev2.txt` | The local test suite and its full output | — |

## Install order

1. Run `preflight_checks_rev2.sql` block by block and keep the output.
2. Run 010, then 020, then 030 in the Supabase SQL Editor as the project owner, one file at a time. Each runs as one
   transaction: if one fails, nothing from it is kept. Stop and send the error text.
3. Create the sync user, allow-list it, expose `omnispace_sync` (not `omnispace_api`) as the onboarding requirements say.
4. Run `acceptance_checks_rev2.sql` block by block and send the output.

010 is meant to run once. A second run stops with "already has an updated_at column" and changes nothing.
020 and 030 can be run again safely.

## Switching OmniSpace off

- At once: `delete from omnispace_sync.allowed_user;`
- Full removal, in this order:
  1. Project Settings → Data API → Exposed schemas: remove `omnispace_sync`, keep the others, save.
  2. `030_omnispace_sync_access_rollback.sql`
  3. `020_omnispace_api_adapter_rollback.sql`
  4. `010_progear_change_tracking_rollback.sql`

  The onboarding document's manual commands (`drop schema omnispace_sync cascade; drop schema omnispace_api cascade;
  drop role if exists omnispace_reader;`, then the 010 rollback) do the same; both paths were tested.

## What rev2 does not do (by design, from the owner's answers)

- No exclusion list and no deletion log. The owner confirmed there are no test orders (Q5) and that staff cancel
  instead of deleting (Q13). A deleted sale stays in OmniSpace until OmniSpace re-syncs that date range.
- Discounts are read from `sale_items.discount_amount` as ProGear's checkout stores them. An order whose line
  discounts do not add up to `sales.discount` is held back and listed by check 2.5 and `v_withheld`.
- Renaming a department or brand reaches OmniSpace only when its products next change.
- Expenses, targets and stock history are not supported (Q9, Q10).
