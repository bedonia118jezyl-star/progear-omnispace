# Product Management Optional Overlays — 19 December 2026

Status: **Local proposal only. Not applied to a database and not included in the accepted 70-migration release.**

The accepted `supabase/security/migration_security_manifest.json` remains at 70 active migrations. The two proposed files are isolated under `supabase/optional_migrations/`; review and a separately authorized migration decision are required before either is promoted or applied.

## Product image storage

`20261219002_product_media_storage.sql` creates or verifies a public-read `product-images` bucket with a 2 MiB object limit and JPEG, PNG, and WebP MIME allowlist. Authenticated active Admin/Manager staff with the existing AAL2 policy can insert, replace, and delete objects. No client write policy is granted to `anon`; public storefront access uses the bucket's public URLs. The product form optimizes a selected image to WebP, max 1600 px and 2 MiB, then associates the public URL with the existing `products.image_url` field. Replacing uploads a new object before updating the record and then attempts to remove the prior object; removing clears the product URL and removes an object only when it belongs to this bucket. Manual external image URLs remain supported by the existing field.

This is single-image-per-product management using the existing schema. Multiple galleries and variant-specific images are not implemented. No media has been uploaded and no product record was modified.

SHA-256: `1D40985480626CA9D5D15F942076FCB1A876CE02D1A8197DDD74BB9248193CE4`

Read-only acceptance SQL: `supabase/tests/product_media_storage_acceptance_readonly.sql`  
SHA-256: `8C52F2AD178A751CB8AAEFE75FC3E4A4D433882B6071D39837DCFFAEF1C6F091`

## Product active/inactive lifecycle

`20261219003_product_lifecycle_status_rpc.sql` adds a restricted audit table and service-role-only status RPC. The backend checks the existing Admin/Manager permission and AAL2 path; the RPC independently verifies active/provisioned staff and current employment before changing `products.is_active`. It logs the actor and before/after status. It does not delete or rewrite products, variants, stock, sales, returns, or `historical_product_lifecycle`. Duplicate requests are no-ops and do not create duplicate audit events.

Public catalog and POS paths remain active-product-only. The management UI allows authorized Admin/Manager users to list active, inactive, or all products and reactivate a product while preserving each variant's separate active status. Other roles retain their existing product editing where granted, but cannot list inactive products or invoke lifecycle changes.

SHA-256: `683440F8E604901AB3763D686453AA0D3B8331FF2AC03066510393C4DFA67A50`

Read-only acceptance SQL: `supabase/tests/product_lifecycle_acceptance_readonly.sql`  
SHA-256: `CDE36B9530B3AC671645C4FC09B57705010D9897A2FD08FF30EA7C850907D9DC`

## Acceptance still required

On 19 December the owner approved a metadata-read policy for active Admin and Manager staff in the `product-images` bucket. The optional migration now includes an authenticated, AAL2-gated `SELECT` policy limited to that bucket, with no anonymous metadata access. The revised policy and validator have not yet been replayed in the local database; the local Docker engine is currently unavailable from this session. No hosted migration or media change has been applied.


Before inclusion or hosted use, replay these overlays in an isolated environment and verify storage role policies, MIME/size enforcement, AAL2 denial, URL/object replacement and removal behavior, service-role-only RPC grants, audit events, inactive catalog/POS exclusion, reactivation, and preservation of historical, stock, and variant records. Hosted migration application and product media uploads remain unauthorized and were not performed.
