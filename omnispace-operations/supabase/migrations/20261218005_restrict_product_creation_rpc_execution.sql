-- Restore the product-write RPC contract observed in the reviewed baseline.
-- Product mutations are available through the privileged backend only.
BEGIN;

REVOKE ALL PRIVILEGES ON FUNCTION public.create_product(
    bigint, bigint, text, text, text, text, text[], bigint[], jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_product(
    bigint, bigint, text, text, text, text, text[], bigint[], jsonb
) TO service_role;

REVOKE ALL PRIVILEGES ON FUNCTION public.bulk_create_products(jsonb)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bulk_create_products(jsonb)
    TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
