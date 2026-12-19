-- Narrow browser access to product variants to the existing catalog read path.
-- Product mutations use the reviewed privileged backend/RPC contract.
BEGIN;

REVOKE ALL PRIVILEGES ON TABLE public.product_variants
    FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.product_variants TO anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.product_variants TO service_role;

DO $sequence_acl$
DECLARE v_sequence regclass;
BEGIN
    v_sequence := pg_get_serial_sequence('public.product_variants','id')::regclass;
    IF v_sequence IS NULL THEN
        RAISE EXCEPTION 'product_variants identity sequence is missing';
    END IF;
    EXECUTE format('REVOKE ALL PRIVILEGES ON SEQUENCE %s FROM PUBLIC, anon, authenticated',v_sequence);
    EXECUTE format('GRANT ALL PRIVILEGES ON SEQUENCE %s TO service_role',v_sequence);
END
$sequence_acl$;

COMMENT ON TABLE public.product_variants IS
    'Product variants are publicly readable under RLS; mutations use privileged backend routines.';

NOTIFY pgrst, 'reload schema';
COMMIT;
