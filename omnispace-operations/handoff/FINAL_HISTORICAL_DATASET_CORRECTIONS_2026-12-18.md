# OP-06B — Final Historical Dataset Corrections

**Date:** 18 December 2026  
**Dataset status:** Corrected cutoff loaded to the isolated local successor; integrity acceptance **CONDITIONAL** because one non-historical Admin/Auth check remains nonzero.

## Exact history boundaries and counts

Business events span **1 December 2023 through 30 November 2026**, Manila time. Sales: **36,410** (34,783 Completed; 1,627 Cancelled); sale items: **59,972**. Purchases/receipts: **215 / 215**, with **14,610** items each. Inventory movements: **139,792**; FIFO layers: **48,224**; reservations: **915**; payments: **36,410**; fulfillments: **12,238** with **73,428** status-history events; returns: **256**. Workforce: **16** (11 active, five former). Customers: **80 synthetic historical customer profiles**, none linked to Auth.

Observed business timestamp boundaries (Asia/Manila):

| Event | First | Last |
|---|---|---|
| Sales | 2023-12-01 09:46 | 2026-11-30 17:56 |
| Fulfillment status history | 2023-12-01 13:23 | 2026-11-30 22:42 |
| Payments | 2023-12-01 09:46 | 2026-11-30 17:56 |
| Purchase date / receipt | 2023-12-01 / 2023-12-01 01:00 | 2026-11-01 / 2026-11-01 01:00 |
| Returns | 2023-12-09 15:27 | 2026-11-17 16:47 |
| Refunds | 2023-12-09 17:27 | 2026-11-17 18:47 |
| Sale inventory movement | 2023-12-01 09:46 | 2026-11-30 22:36 |

All 33-validator historical cutoff and chronology checks returned zero violations. Database `created_at` values are UTC; the table above shows Manila-local business time. System `updated_at` audit stamps are not historical business events.

## Corrected financial reconciliation

| Measure | Corrected total |
|---|---:|
| Completed gross merchandise | ₱131,295,326.55 |
| Completed-order discounts | ₱322,134.04 |
| Net merchandise before returns | ₱130,973,192.51 |
| Separately recorded tax | ₱15,819,059.03 |
| Delivery fees | ₱852,300.00 |
| Completed sales / successful payment total | ₱147,644,551.54 |
| Successful refunds (256) | ₱485,559.14 |
| Net receipts after refunds | ₱147,158,992.40 |
| FIFO COGS gross / returned-cost restoration / net | ₱64,825,130.86 / ₱181,137.98 / ₱64,643,992.88 |
| Net merchandise after returned items | ₱130,487,633.37 |
| Gross profit after returns | ₱65,843,640.49 |
| Closing inventory | 8,795 units / ₱8,536,182.75 |

Closing inventory by location: Central Warehouse **8,100 / ₱7,847,213.10**; Main Store **695 / ₱688,969.65**. Refunds match the successful refund ledger and remain within successful collections. Tax refunded is zero because the current refund workflow refunds item subtotal only. The canonical channels remain **Walk-in** and **Online**.

Annual values (orders include completed and cancelled; financial measures are completed sales unless otherwise specified):

| Year | Completed | Cancelled | Net merchandise | Tax | Delivery | Completed paid | Refunds | Net receipts | Net COGS | Gross profit after returns |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2023 | 1,130 | 56 | ₱4,000,738.79 | ₱483,352.65 | ₱27,200.00 | ₱4,511,291.44 | ₱14,682.19 | ₱4,496,609.25 | ₱1,998,953.33 | ₱1,987,103.27 |
| 2024 | 11,480 | 518 | ₱41,373,083.83 | ₱4,998,214.08 | ₱278,700.00 | ₱46,649,997.91 | ₱159,001.31 | ₱46,490,996.60 | ₱20,494,167.15 | ₱20,719,915.37 |
| 2025 | 11,300 | 517 | ₱42,831,015.93 | ₱5,173,609.76 | ₱282,400.00 | ₱48,287,025.69 | ₱179,476.60 | ₱48,107,549.09 | ₱21,089,132.39 | ₱21,562,406.94 |
| 2026 | 10,873 | 536 | ₱42,768,353.96 | ₱5,163,882.54 | ₱264,000.00 | ₱48,196,236.50 | ₱132,399.04 | ₱48,063,837.46 | ₱21,061,740.01 | ₱21,574,214.91 |

All 36 monthly rows are preserved in [the corrected monthly financial CSV](../supabase/initialization/op06b-20261218/generated_cutoff_corrected/monthly_financial_summary.csv); yearly source rows are [here](../supabase/initialization/op06b-20261218/generated_cutoff_corrected/annual_financial_summary.csv).

## Validator result and F01–F07

The latest read-only runner checked exactly 33 named conditions. **32 checks had zero failures.** Sole nonzero: `staff_access_matches_employment_and_identity = 1`; this concerns the one local Admin identity and disabled email Auth, not historical employee attribution. The prior acceptance file for the old cutoff is not authoritative for this result. Use `op06b_successor_acceptance_2026-12-18.csv/.json`.

| Finding | Result | Evidence / limitation |
|---|---|---|
| F01 — financial definitions | **PASS**, integration rounding conditional | Tax/channel/discount/payments/refund/FIFO calculations reconcile. The source returns exact item subtotals ₱2,867.485 and ₱720.515; PostgreSQL numeric currency rounding records ₱2,867.49 and ₱720.52. The adapter's view compares the rounded refund in cents to the unrounded subtotal in cents and rejects each by ₱0.005. It withholds refund amounts totaling ₱3,588.01; the combined rounding excess is ₱0.01. This originates in the authoritative adapter's comparison rule, not a mismatch in ProGear's recorded refund values. Require Super Admin confirmation of the shared rounding rule; do not alter source records or the rev2 package locally. |
| F02 — fail-closed parser | **PASS** | Self-test accepts full zero set and rejects nonzero, duplicate and missing checks. |
| F03 — invalid-state handling | **PASS** | 15 rollback-only negative probes rejected invalid catalog, stock/FIFO, payment, return, actor, chronology and fulfillment cases. |
| F04 — supplier return claims | **PASS** | Rollback-only claim create/submit/approve/resolve and authorization tested; no fixture remained. |
| F05 — staff authentication/MFA | **BLOCKED** on successor | Local source config enables email, but the running Auth provider remains disabled. Admin password setup and MFA have not been completed; one access-state check remains failed. Reference-stack Manager TOTP/customer Auth passed separately. |
| F06 — event chronology/cutoff | **PASS** | 2023-12-01 through 2026-11-30 business events; validator chronology and cutoff checks zero. |
| F07 — historical customer identity | **PASS** | 80 profiles are synthetic historical customers and intentionally have no Auth linkage; no real customer identity was copied. |

No whole-dataset regeneration was performed. Corrected data artifacts and prior checkpoints were preserved. The final corrected successor checkpoint hash is recorded in the acceptance report and SHA-256 manifest.

## Targeted follow-up — local acceptance and rounding investigation

The 33-check validator was rerun after the service checks against both the corrected successor and the separate restored checkpoint. Each run returned **32 zero-failure checks and one failure**, `staff_access_matches_employment_and_identity = 1`; the historical, financial and chronology checks remained zero. The current per-check output is [op06b_successor_acceptance_2026-12-18.csv](op06b_successor_acceptance_2026-12-18.csv).

The source values were read from the installed local v1.3-rev2 SQL view:

| Return | Exact returned-item subtotal | ProGear refund recorded | Adapter result | Excess above exact subtotal |
|---|---:|---:|---|---:|
| PG-OPS-RET-20260107-0024 | ₱2,867.485 | ₱2,867.49 | `REFUND_EXCEEDS_RETURNED_SUBTOTAL` | ₱0.005 |
| PG-OPS-RET-20260904-0017 | ₱720.515 | ₱720.52 | `REFUND_EXCEEDS_RETURNED_SUBTOTAL` | ₱0.005 |

Calculation order in the adapter: compute each line's `(subtotal - line discount) / quantity × returned quantity × 100` without rounding; independently round source `refund_amount` to cents; compare the rounded integer-cent refund to the summed unrounded exact-cent subtotal; withhold when the rounded amount is larger. Both line subtotals land exactly on a half cent, so PostgreSQL's normal half-up currency rounding creates the 0.5-cent per-return difference. Total withheld refunds are ₱3,588.01, while the actual combined rounding excess is only ₱0.01. This is an adapter/reconciliation-rule issue. A shared decision is required on comparing rounded currency amounts versus exact fractional cents. No adapter code or historical source values were changed.

Rev2 read-only acceptance returned the expected PSG/v1.3-rev2/Asia-Manila/PHP/exclusive-tax metadata and all eight change-tracking trigger pairs. The sync allowlist has zero users. The authenticated role was denied by `OmniSpace sync access denied`; `anon` was denied schema access. The local export view has 59,972 stable non-null unique line keys, 2,697 cost-gap lines on cancelled orders, and two withheld return rows totaling ₱3,588.01. HTTP requests for `omnispace_api` return 406 because the local API exposes only `public,graphql_public`; therefore HTTP pagination and complete source-to-export reconciliation remain blocked.

The current local Auth service still has email login disabled although `supabase/config.jsonc` requests it. Supabase CLI 3.6.0 is available through npx. Docker identifies the successor stack as `progear-local-reconstruction`, but the standard CLI `config.toml` is absent; the custom `config.jsonc` is not sufficient for the supported CLI lifecycle. The only `.temp/project-ref` points to production, and no lifecycle action was run. Ignored local-only app profiles were prepared with loopback URLs and blank keys; hosted profiles were preserved. Admin remains invited without verified MFA; the 33-check validator remains 32/33 on both successor and restored checkpoint. Local API health is 200; managerial/customer app and OmniSpace HTTP acceptance remain blocked on safe local configuration.
