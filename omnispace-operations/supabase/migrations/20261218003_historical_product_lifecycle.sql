-- Historical availability metadata for the approved academic operations import.
-- It records synthetic business lifecycle dates, separate from created_at/audit time.
BEGIN;
CREATE TABLE IF NOT EXISTS public.historical_product_lifecycle (
  product_id bigint PRIMARY KEY REFERENCES public.products(id) ON DELETE RESTRICT,
  available_from date NOT NULL,
  discontinued_after date,
  provenance text NOT NULL CHECK (provenance IN ('Existing master catalog window','Synthetic historical extension')),
  CONSTRAINT historical_product_lifecycle_dates_check CHECK (discontinued_after IS NULL OR discontinued_after >= available_from)
);
ALTER TABLE public.historical_product_lifecycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.historical_product_lifecycle FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.historical_product_lifecycle FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE public.historical_product_lifecycle IS 'Internal synthetic business availability timeline used for historical data validation; not exposed through client roles.';
COMMIT;
