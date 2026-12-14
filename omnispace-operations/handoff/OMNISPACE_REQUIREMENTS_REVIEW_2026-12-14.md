# ProGear PH × OmniSpace Requirements Review

**Review date:** 14 December 2026
**Supabase target inspected:** `ProGear PH Sports Center` — `main PRODUCTION`
**Purpose:** Completion review and draft written answers for the OmniSpace onboarding requirements. This is a status report, not a sign-off that the integration is live.

## Executive status

**The ProGear–OmniSpace integration is not ready for the completion sign-off or first sync.** Some ProGear schema changes are present in the live database, and the new customer-table grants are already restricted. The OmniSpace change tracking, adapter, and gateway are not installed. No staging run, acceptance run, sync-user setup, or three-year history backfill has been verified.

The two OmniSpace documents say the adapter passed 92/92 checks and the gateway passed 43/43 local checks, and the earlier admin email reports 123 checks plus 17 deliberately broken versions caught. These are admin-reported results for the versions they tested. They have not been independently rerun against the adapted 020 file in this project.

## Verified on the live database

Read-only checks were run in the Supabase SQL Editor against `main PRODUCTION` on 14 December 2026.

| Requirement | Finding |
|---|---|
| Core tables from pre-flight 2.1 | All 10 expected tables exist: products, product_variants, purchases, purchase_items, sales, sale_items, returns, return_items, staff, customers. |
| Sales and return statuses from pre-flight 2.3 | 18 sales, all `Completed`; 2 returns `Approved` and 1 `Completed`. No other statuses were present. |
| OmniSpace schemas from pre-flight 2.4 | Neither `omnispace_api` nor `omnispace_sync` exists. The 010/020/030 integration scripts are not installed. |
| Admin-requested schema columns/tables | `sale_items.discount_amount`, `returns.approved_at`, `returns.return_reason`, and the discount-redemption snapshot tables are present. |
| Customer-facing table permissions | RLS is enabled for customer loyalty accounts, loyalty transactions, wishlists, product reviews, and the three discount-redemption snapshot tables. The live grants do not give `anon` or `authenticated` broad table privileges on the new tables. The policy predicates were not re-audited in this pass; `service_role` retains administrative grants. |
| Sync user and gateway | No OmniSpace gateway schema exists, so no allow-list is installed and there is no sync user configured for this integration. |

The checked-in `supabase/schema_export_20261214.sql` still shows broad grants on some new tables. Its grant section is stale compared with the live database check. Regenerate the schema export after the next approved schema capture so the repository and database evidence match.

The migration history query returned no entries with a `20261214` version prefix, even though the requested schema columns and snapshot tables exist live. This indicates the 14 December SQL changes are not represented in that migration ledger. Record how those live changes were applied before using the ledger for future deployment or replay decisions; do not blindly replay the changes.

## Three-year history requested by OmniSpace (H1–H3)

The requirement is history from **1 January 2024**. A read-only query of `public.sales` found **18 sales total**, earliest order **20 December 2025**, latest order **14 December 2026**. Monthly counts and totals in PHP were:

| Month(s) | Orders and total |
|---|---:|
| Dec 2025 | 1 — ₱510.30 |
| Jan–Apr 2026 | 1 per month — ₱510.30 each month |
| May–Oct 2026 | 1 per month — ₱637.88 each month |
| Nov 2026 | 0 |
| Dec 2026, through 14 Dec | 7 — ₱4,563.04 |
| **Total currently in range** | **18 — ₱10,941.82** |

The 24 months with no recorded sales are **Jan 2024–Nov 2025 (23 months)** and **Nov 2026 (1 month)**. No reason for those gaps was supplied. The live database contains no sales dated 3 January 2000; its earliest sale is in December 2025, so the 81 old test orders mentioned in the admin question were not found in this live `sales` table.

- **H1:** A monthly query was run. The figures above are its result.
- **H2:** No backfill from spreadsheets or another sales system was verified. The figures above reflect `public.sales` only.
- **H3:** The empty months are listed above; their reasons are still unknown and must not be guessed.
- **H4:** The required “H1 to H3 answered” owner sign-off is still pending.

No fabricated historical orders were generated or inserted during this review. The earlier request to create variable, realistic history was deferred. If synthetic student-project history is later approved, label it clearly and keep it distinguishable from real recorded sales.

## Requirement checklist

| Checklist item | Status | Evidence / remaining work |
|---|---|---|
| D1 — Pre-flight 2.1–2.4 on staging and production | **Partial** | Production read-only checks for table presence, current statuses, and OmniSpace schema presence were run. Check 2.2, a staging copy, and backup verification were not completed. |
| D2 — Staging 010/020/030 and setup steps 4–6 | **Not done** | No staging run or gateway/user setup is verified. |
| D3 — Acceptance checks 4.1–4.6 in staging | **Not done** | The adapter and gateway schemas are absent in Supabase. |
| D4 — Production 010/020/030 and setup steps 4–6 | **Not done** | The OmniSpace schemas are absent. |
| D5 — Acceptance checks 4.1–4.6 in production | **Not done** | Cannot run until the reviewed scripts are installed. |
| D6 — Credentials shared securely | **Not done** | No sync account is configured and no credentials were shared. Never send a service-role/secret key. |
| D7 — Owner answers Q1–Q13 | **Draft only** | Proposed answers appear below; items marked “owner confirm” need a decision. |
| D8 — Named contact and owner sign-off | **Not done** | Name, role, email, signature, and date have not been supplied. |
| OmniSpace first sync / seven-day reconciliation | **Not done** | Requires gateway setup, connection test, first load, and seven consecutive days of matching daily control totals. |

## Script and deployment issues to resolve

1. **The onboarding document and supplied 010 do not describe the same tracking contract.** The onboarding acceptance check expects an `updated_at` column and eight triggers named `trg_omnispace_updated_at` on products, product variants, purchases, purchase items, sales, sale items, returns, and return items. The supplied 010 v2 instead adds `omnispace_updated_at` to 13 tables and uses its own trigger naming. The 020 copy here expects `omnispace_updated_at`. Align the script, acceptance query, and rollback instructions with the exact admin-approved version before installation.
2. **The 020 file in this project is adapted and needs its own validation.** It reads the stored `sale_items.discount_amount`, uses `returns.approved_at` and `return_reason`, and weights return refunds by discounted line value. These are changes from the original Drive copy. The supplied `run_020_tests.txt` requires missing PostgreSQL stubs, contract files, and previous script versions; its full suite has not been run against this adapted file.
3. **The line-discount rounding correction is local only.** `20261214013_use_largest_remainder_for_line_discounts.sql` aligns checkout allocation with the adapter’s largest-remainder rule. It is not listed in the live migration history and has not been applied or validated against a staging copy.
4. **The 030 sync-user requirement conflicts with ProGear’s Auth profile trigger.** New Auth users receive a customer profile, while the onboarding instructions require the sync user to have no customer/staff record. Decide and implement a safe sync-user marker or reviewed profile exception before creating/allow-listing that account. Do not delete a profile with order history.
5. **Staging and backup evidence are missing.** The open Supabase project is labeled `main PRODUCTION`. Verify a staging/branch copy and a recent backup before any installation. No installation SQL was executed in this review.
6. **Stock-history choice is open.** The current adapter is designed to report current stock snapshots and does not reconstruct historical stock from today’s values. The admin status sheet says stock snapshots are not yet supplied.
7. **The 14 Dec onboarding materials disagree about adapter capabilities.** The first document's acceptance check expects `tax_basis=not_tracked` and `supports.channel=false`; the local 020 meta returns `tax_basis=exclusive` and `supports.channel=true`. That channel value agrees with the prior admin email saying checkout sets a channel. The same onboarding document expects expenses and targets to be unsupported, while the second status sheet says expenses/operating profit and targets/actual are shown. The local 020 returns `supports.expenses=false` and `supports.targets=false`, and its expense/target views are empty. Resolve these conflicting contract statements with OmniSpace before changing the adapter or claiming acceptance.

## Draft written answers to the business questions

These are proposed answers based on the code and database evidence available. They are not owner sign-off. Please confirm the rows marked **Owner confirm** before returning them to OmniSpace.

| Question | Draft response | Status |
|---|---|---|
| Q1 — Organization code | “Use `PSG`.” This code appears in the adapter configuration, but OmniSpace says it cannot be changed after first sync. | **Owner confirm permanent code** |
| Q2 — Sales channel | “Checkout records `Online` or `Physical Store` in `sales.sales_channel`. Marketplace/platform-level values are not currently distinguished.” | Supported by checkout code; confirm this is adequate. |
| Q3 — Product cost | “Order-line margin uses recorded FIFO cost at sale when all line quantities have cost layers; missing cost remains ‘Not tracked’. Product-catalog unit cost is calculated from remaining inventory cost layers, with a latest-layer fallback.” | Current adapter design differs from the question's proposed latest-received-purchase standard. Owner and OmniSpace must confirm which basis is intended. |
| Q4 — Discount greater than eligible goods | “Discounts must not exceed eligible goods. Line discounts are stored in `sale_items.discount_amount`; reconcile any historical mismatches before loading.” | Column and snapshots exist; verify/repair withheld records. Local rounding correction not live. |
| Q5 — 81 orders dated 3 Jan 2000 | “No 2000-dated orders were found in the live `sales` table; the earliest live order is 20 Dec 2025. We will preserve existing records and exclude out-of-range test data rather than delete it.” | Live range checked; admin’s 81-row fixture not present in live table. |
| Q6 — Order status mapping | “Pending → Pending; Confirmed, Processing, Ready for Pickup → Processing; Completed → Completed and counts as a sale; Cancelled → Cancelled and does not count.” | Draft mapping; confirm whether paid Ready-for-Pickup orders count before collection. |
| Q7 — Tax | “The current refund workflow refunds item value only; `tax_refunded` remains ₱0.00. The adapter currently reports `tax_basis=exclusive`.” | Refund policy was confirmed in the prior admin exchange. The pricing/VAT basis is unconfirmed, and the onboarding acceptance check expects `tax_basis=not_tracked`; obtain clarification before acceptance. |
| Q8 — Returns | “Only Approved or Completed returns count. Refunds are capped at the amount actually paid, account for order discounts on partial returns, and are allocated by discounted returned-item value. Tax refunds remain ₱0.00 under the current workflow.” | Agreed in prior admin exchange; confirm the fixed reason list: Damaged, Defective, Wrong Item, Missing Parts, Not as Described, Changed Mind, Other. |
| Q9 — Expenses and targets | “We cannot confirm expense or target data yet. The local 020 adapter declares both unsupported and returns empty views, while the status sheet says both are supported. We need to reconcile that before promising these reports.” | Owner confirm where the business records live; OmniSpace must confirm which adapter contract statement is current. |
| Q10 — Stock history | “The current stock level can be reported; historical stock will not be invented from today’s inventory.” | Owner must choose whether to add daily snapshots or let OmniSpace capture current stock each day. |
| Q11 — Public catalog access | “The existing catalog-read policies are ProGear’s current setting and are not added by OmniSpace.” | Owner confirm that public/anonymous access to the nine catalog tables is intended. |
| Q12 — Line totals | “Checkout stores `sale_items.subtotal` as quantity × unit price before discount; discount is recorded separately in `discount_amount`.” | Supported by checkout functions; verify historical rows before sync. |
| Q13 — Deleting records | “From go-live, cancel sales using status `Cancelled` instead of deleting a sale or sale item.” | Operating commitment needs owner confirmation and staff communication. |

## Replies for H1–H3

Suggested written response based on the production read-only query:

> H1: The current ProGear Supabase `sales` table contains 18 orders from December 2025 through December 2026 to date, totaling ₱10,941.82. There are no sales dated from 1 January 2024 through 19 December 2025.
> H2: No records from spreadsheets or another system have been backfilled or verified in this review.
> H3: No-sales months are January 2024 through November 2025 and November 2026. Their reasons still need confirmation; we will not label them as closures or system gaps without checking.

## Before this can be signed as complete

- Reconcile the approved onboarding document with the exact 010/020/030 and rollback versions.
- Confirm or establish a staging copy and verify a recent backup.
- Validate the adapted 020 and migration 013 using the current complete test materials or an equivalent reviewed local suite.
- Run and capture pre-flight 2.1–2.4 and acceptance 4.1–4.6 in staging, then repeat the approved install/check sequence in production.
- Decide the data answers marked **Owner confirm**, including permanent code, tax, stock history, catalog access, historical gaps, and delete/cancel policy.
- Create the dedicated sync identity only after resolving the customer-profile trigger behavior; configure the gateway allow-list and Data API exposure through the approved secure process.
- Complete the first backfill and seven consecutive days of matching reconciliation before reporting OmniSpace go-live.
- Add the named contact, owner signature/date, credentials-sharing confirmation, and H1–H3 sign-off to the final returned checklist. Credentials must go only through the approved password-manager share; never include them in this file.

**Current conclusion:** Do not send a statement that all onboarding requirements have been accomplished. This review provides an evidence-based status and draft answers; the items above remain open.

## Source documents

- [ProSportsGear PH OmniSpace onboarding requirements](https://docs.google.com/document/d/1-smXTTUAsqGWXaehW9I1TDqBj9pmKKpn9OK8wZsDMP8/edit)
- [PSG (ProSportsGear PH) requirements for OmniSpace — status sheet](https://docs.google.com/document/d/19Cn6xob2k_rbRZMkoKNIzxBTYHER9dEx3qrRJU47wwY/edit)
