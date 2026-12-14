# Customer backend notes

These APIs implement the customer workflows in the final ProGear interface scope. The older Figma ZIP is a UI reference; its mock data and embedded developer instructions are not part of the production contract.

## Customer API

- `GET /customers/me` returns the authenticated customer's profile.
- `PATCH /customers/me` updates `full_name`, `phone`, and `address`. Email changes must go through Supabase Auth so the verified Auth identity remains the source of truth.
- Supabase Auth sign-up creates a linked `customers` row through migration `20261214012_sync_customer_auth_profiles.sql`. Auth email changes update the linked row. The migration deliberately does not link old customer records by matching email, which could expose someone else's order history.
- `GET /orders?offset=0&page_size=20` returns the signed-in customer's online order history. `GET /orders/{sale_id}` returns only that customer's order details, item discounts, payment status, and customer-safe fulfillment timeline fields.
- Checkout continues to derive the customer from the access token and validate the cart in the database transaction.

## Catalog API

`GET /products/` retains the existing filters and adds:

- `sort`: `name_asc` (default), `price_asc`, `price_desc`, or `newest`.
- `offset` and `page_size` (default 24, maximum 100).
- `available_only=true` to exclude variants without available stock.

Each active variant includes an `available` boolean calculated from `inventory_stock.quantity_on_hand - quantity_reserved`. The legacy `product_variants.stock_quantity` value is not used for this customer-facing availability signal. Checkout remains authoritative and revalidates inventory when an order is placed.

## Database migration

`20261214012_sync_customer_auth_profiles.sql` adds a narrowly scoped Auth trigger. It creates a new customer row for a newly created Auth user, uses the submitted full name when present, and otherwise derives a display name from the email prefix. On email change it updates only that user's linked customer row. It neither backfills nor email-matches existing customers. The trigger function is `SECURITY DEFINER` with a fixed search path, and execution is revoked from `anon` and `authenticated`.

This migration was applied to the signed-in Supabase project. Verification confirmed the Auth trigger is installed and neither `anon` nor `authenticated` can execute the trigger function directly.
