-- Local corrective migration 20261218001.
-- The accepted product RPC migration reads/writes product_variants.attributes,
-- but the 64-file reconstruction baseline did not define the column.
-- Add the intended nullable JSON object field without changing existing rows,
-- grants, RLS policies, or historical migrations.
BEGIN;

ALTER TABLE public.product_variants
    ADD COLUMN IF NOT EXISTS attributes jsonb;

DO $constraint$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.product_variants'::regclass
          AND conname = 'product_variants_attributes_object_check'
    ) THEN
        ALTER TABLE public.product_variants
            ADD CONSTRAINT product_variants_attributes_object_check
            CHECK (attributes IS NULL OR pg_catalog.jsonb_typeof(attributes) = 'object');
    END IF;
END
$constraint$;

COMMENT ON COLUMN public.product_variants.attributes IS
    'Optional JSON object of descriptive variant attributes used by product create/update RPCs.';

COMMIT;
