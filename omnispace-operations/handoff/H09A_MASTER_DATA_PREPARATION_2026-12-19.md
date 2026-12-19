# H09A Master Data Decision Reconciliation

Date: 19 December 2026

Status: **PREPARED — NOT IMPORTED**

## Authentication status

The owner completed a normal primary Admin sign-in and TOTP verification through the clean staging-v2 preview, and the authenticated Admin dashboard opened. H08 remains conditionally accepted: live AAL1 denial and non-Admin authorization tests remain deferred to final hosted security acceptance.

The temporary H08D diagnostic route and source file are absent (`src/app/h08d-local-probe/` and `page.tsx` do not exist). The prior clean preview build also contained no probe route. No probe or authentication override was retained.

## 1. Proposed master-data scope and counts

Baseline: `supabase/initialization/master-data-20261217/`, bundle `progear-master-data-20261217-r2`, sourced from the 15 December pre-OmniSpace archive (SHA-256 `41A9D88CC24601E666B90738540B31A61A45513292862AE51CA8628AB7EDAB81`). All 15 pinned bundle files match their manifest. The scope is these 12 tables only:

| Table | Baseline rows |
|---|---:|
| Departments | 8 |
| Brands | 34 |
| Activity classifications | 6 |
| Activities | 48 |
| Activity-classification mappings | 49 |
| Products | 203 active |
| Product-activity mappings | 348 |
| Product-audience mappings | 285 |
| Product variants | 833 active |
| Suppliers | 6 |
| Inventory locations | 2 |
| Business settings | 1 |

No staff/Auth, customer, sales, purchase, return, payment, supplier-claim, loyalty, stock quantity, cost layer, movement, reservation, or synchronization data is in this master-data import. No opening stock balance is proposed. Product image URLs remain omitted because all 203 archived URLs were null.

The approved discontinued-product extension remains a separate subsequent catalog step: 8 inactive historical products and 16 variants. If that extension is separately approved and applied, the catalog becomes 211 products (203 active, 8 inactive) and 849 variants (833 active, 16 inactive). It does not change the 12-table master-data bundle counts above and does not create opening stock.

## 2. Business settings reconciliation

The archived row is PHP, 12% tax, active, but its delivery fee is PHP 0.00. The established decisions supersede that archived fee: the import candidate must use **PHP 100.00 delivery**, retain PHP currency and 12% tax, and remain active. The existing workflow must continue to charge delivery only for eligible online delivery orders; Click & Collect remains free and POS/Walk-in sales remain fee-free. The online-order function already selects the configured fee for delivery and zero for collection; the POS path records no delivery fee.

Asia/Manila is an established application/reporting time zone, not a column in the `business_settings` import schema. Existing backend reporting and SQL workflows explicitly use Asia/Manila. The master-data load should not add a schema field or alter that approved behavior.

The business rules above require no new owner decision. They do require a separately prepared, reviewed settings adjustment in the derived import package; do not edit the archived source CSV or silently change its manifest.

## 3. Supplier profiles

The proposed six active suppliers and their business categories are:

| Supplier | Proposed profile |
|---|---|
| Pro Athletics Trading | General athletic equipment and apparel |
| Global Sports Distribution | Multi-sport wholesale distribution |
| Court & Racket Supplies | Court-sport and racket equipment |
| Team Sports Merchandising | Team uniforms and team-sport goods |
| Fitness Gear Wholesale | Fitness and training equipment |
| Outdoor Adventure Supplies | Outdoor and camping equipment |

These are the six source organization names, with category descriptions inferred from the names. The archive also contains contact-person, phone, email, and address fields. Their fictional status has not been independently established, so those contact values must not be copied into the target as verified fictional data. For the approved safe-fictional profile decision, create a separate sanitized supplier overlay with clearly synthetic contact values (or leave optional contact fields blank); keep the archived bundle unchanged. Do not send supplier contacts to OmniSpace.

## 4. Product-description validation

`handoff/PRODUCT_DESCRIPTION_REFRESH_2026-12-15.csv` is a separate generated overlay, not part of the archived bundle and not applied. Structural review found 203 product-keyed rows, 203 nonblank and unique proposed descriptions, each 93–118 characters. That establishes coverage and basic completeness only; no editorial review has been completed to validate factual claims, materials, fit, sizing, compatibility, or product-specific claims. Editorially review every proposed description against its product record before preparing a separate versioned overlay. Product imagery remains a separate workstream.

## 5. Existing staging conflicts and reconciliation strategy

The accepted clean migrations seed the 8 department names/slugs and the two canonical locations (`CENTRAL-WH`, `MAIN-STORE`). The candidate local loader is designed to preserve those migration-created timestamps while requiring the expected rows and operational fields to match. It compares all other in-scope tables to the source and aborts on mismatches. The prior hosted preflight established empty operational tables; it did not establish current row-by-row master-data contents after H08 provisioning. Therefore exact current staging master-table conflicts are **not verified in this preparation**.

Before any eventual import, run a fresh read-only, reference-pinned inventory of the 12 target tables and zero-stock state. Reconcile only the known migration-seeded departments and locations by stable business keys and exact expected fields. Preserve their IDs and timestamps. For every other table, accept only a complete exact match or an empty table; any partial/different row set, duplicate SKU, ID/unique-key collision, nonzero stock, or unexpected operational data must stop the transaction. Do not overwrite, delete, or broadly upsert conflicting records. The existing single primary Admin/Auth identity is outside the bundle and must remain untouched.

## 6. Expected counts after staged initialization

After the 12-table master import, expected totals are exactly the counts in Section 1. The existing 8 departments and 2 locations are reconciled rather than duplicated. The variant-creation mechanism is expected to yield **1,666 inventory-stock rows** for 833 variants across 2 locations, all with zero on-hand and zero reserved; 833 variant aggregate stock values must also be zero. Cost layers, inventory movements, and reservations remain zero. The master import must leave sales, purchases, returns, payments, customers, and loyalty data empty and preserve the existing Admin/Auth identity.

After the separate 8-product/16-variant discontinued extension, expected totals become 211 products and 849 variants; zero-stock rows become 1,698, all zero. Historical transaction data is a later, separate load with its own approved files, validation, and authorization.

## 7. Transaction, rollback, and validation procedure

1. Prepare a derived, target-specific package from the pinned archive without modifying the archived bundle. Apply the established PHP 100 fee and sanitized fictional supplier contacts; include any separately editorially approved description overlay only as its own pinned artifact. Generate a new checksum manifest for that derived package and have it reviewed before use.
2. Take a fresh staging backup/checkpoint and run a read-only check against the exact authorized replacement project reference. Confirm the existing primary Admin, expected seeded department/location rows, empty operational tables, zero stock, and empty sync allowlist.
3. Use a separately reviewed hosted loader with an explicit project-reference guard. Stage CSVs in temporary tables; validate manifest hashes/counts, foreign keys, SKU uniqueness, settings, active product/variant counts, supplier fields, location codes, and all conflict rules before inserting.
4. Perform inserts/reconciliation, sequence advancement, and post-load equality checks in one database transaction. Any failed guard or mismatch raises an error and rolls back the whole import. Never run the existing loopback-only local loader against hosted staging.
5. Run the read-only post-load validator. Require exact catalog/mapping/supplier/location/settings counts; 203 active products and 833 active variants; zero image URLs from the archive; zero stock/reservations/cost layers/movements; no operational/customer data added; unchanged one Admin/Auth identity; and unchanged empty synchronization allowlist.
6. Apply the discontinued extension only in a later, separately approved transaction, then validate 211 products, 849 variants, 8 inactive historical products, 16 inactive variants, valid lifecycle rows, and zero stock for discontinued items.

No import, hosted query, or account/data change was performed for this report.

## 8. Loader checksum discrepancy

The authoritative local loader is the copy in `supabase/initialization/master-data-20261217/`, because its actual SHA-256 matches the pinned bundle manifest:

- Expected and actual authoritative SHA-256: `8043BC6DE69E1867189EBB63653394FC9F0D2F2F435E5FDC6B6D87841F133833`.
- Copied OP-06B loader manifest expectation: `8043BC6DE69E1867189EBB63653394FC9F0D2F2F435E5FDC6B6D87841F133833`.
- Actual copied OP-06B loader SHA-256: `B2E8301366ED69766C6639AB9C9E26B0B4105B30B0589D3020C08D25F912CCCA`.

The copied loader is not a valid checksum-matched member of its bundle. Its substantive guard changes are weaker in two respects: it permits a null `inet_server_addr()` where the authoritative loader rejects connections that cannot be proven to use IPv4 loopback, and it rejects only customers linked to Auth or using `@progear.example` instead of rejecting any existing customer row. The remaining import logic is materially the same in the reviewed guard sections. The copied README's claim of stricter empty-database guards is therefore not supported by the loader comparison. Preserve both files; do not overwrite or regenerate either checksum. Use only the authoritative checksum-matched local loader for isolated local rehearsal, and prepare a new explicit-target hosted loader separately if later authorized.

## Unresolved owner decisions

No additional decision is required on currency, tax, delivery, Click & Collect, POS fees, timezone, product activity, discontinued history, fictional supplier profiles, or opening inventory; these are established above. The remaining work is execution preparation: editorial review of the 203 description proposals, sanitization of supplier contact fields, construction and checksum review of the derived target package, and a fresh staging conflict check. A separate explicit authorization is still required before hosted import or historical-data execution.
