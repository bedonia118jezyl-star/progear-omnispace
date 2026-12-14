# OmniSpace v1.3-rev2 staging preflight results

**Date:** 15 December 2026 (Manila)
**Project:** `ProGear-Staging` (`corcfscscbttapyppyjy`, Supabase Free/Nano, eu-west-1)
**Schema source:** `progear_latest_schema.sql`, Dec 14 schema-only export
**Package:** v1.3-rev2; archive SHA-256 `676F176A1ACC83F071ACE3F64D18FA326E8D33D51D8C55C23121F95C57BE67CA`; 13/13 manifest file hashes match.

These checks were run in the staging SQL Editor only. Production was not changed.

| Check | Observed result | Status / note |
|---|---|---|
| Restore verification | `public_base_tables = 53` | Dec 14 schema restored. The export contains no application data. |
| 2.1 Required tables | 13 rows: `customers`, `departments`, `inventory_cost_layers`, `product_variants`, `products`, `purchase_items`, `purchases`, `return_items`, `returns`, `sale_item_cost_layers`, `sale_items`, `sales`, `staff` | Pass; expected 13. |
| 2.2 Required columns | 9 rows: `customers.auth_user_id`; `returns.approved_at`, `returns.return_reason`; `sale_items.discount_amount`; `sales.delivery_fee`, `sales.discount`, `sales.sales_channel`, `sales.tax_amount`; `staff.auth_user_id` | Pass; expected 9. |
| 2.3 Statuses in use | `Success. No rows returned` | Staging is schema-only and has no sales or returns; this does not validate production statuses. No test/seed data was added. |
| 2.4 OmniSpace schemas absent | `Success. No rows returned` | Pass; `omnispace_api` and `omnispace_sync` were absent before package installation. |
| 2.5 Discount reconciliation | `Success. No rows returned` | Pass for the empty staging dataset; no synthetic sales were added. |
| 2.6 Auth signup trigger | Initial result: 0 rows. After the schema restore, the staging `auth.users` trigger was absent. | Recreated only in staging, matching production exactly: `on_auth_user_customer_profile_sync AFTER INSERT OR UPDATE OF email ON auth.users FOR EACH ROW EXECUTE FUNCTION sync_customer_auth_profile()`. The function came from the Dec 14 export. Rerun returned one row: `on_auth_user_customer_profile_sync`, `sync_customer_auth_profile`. Production trigger/function were not changed. |

## Next staging steps

1. Run the exact v1.3-rev2 files 010, 020, and 030, in order, one at a time; capture each success or stop on error.
2. Before creating the dedicated staging sync Auth user, verify its chosen email has zero matches in both `public.customers` and `auth.users`.
3. Create the staging Auth user with Auto Confirm and no metadata, then allow-list it. Keep its customer row and the signup trigger unchanged.
4. Expose only `omnispace_sync` in the staging Data API, then run acceptance checks 4.1-4.5. Check 4.6 requires a screenshot of the exposed-schema setting. No acceptance run or permission exposure has been done yet.
5. The package acceptance file includes checks 4.1-4.5; the onboarding requirements define 4.6 as a screenshot. Follow both sources.
