BEGIN;

-- Migration 15001 restores the established updated_at trigger on purchases.
-- The column was present in the referenced live export but absent from this
-- repository's earlier purchase table migration sequence.
ALTER TABLE public.purchases
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

COMMENT ON COLUMN public.purchases.updated_at IS
    'Last update time maintained by public.omnispace_set_updated_at().';

NOTIFY pgrst, 'reload schema';
COMMIT;
