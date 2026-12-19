-- Align the persisted channel contract with the approved OmniSpace values.
-- Existing Physical Store values are the same business channel as Walk-in.
BEGIN;

ALTER TABLE public.sales DROP CONSTRAINT IF EXISTS sales_channel_check;
UPDATE public.sales SET sales_channel = 'Walk-in' WHERE sales_channel = 'Physical Store';
ALTER TABLE public.sales
    ADD CONSTRAINT sales_channel_check
    CHECK (sales_channel IS NULL OR sales_channel IN ('Online', 'Walk-in'));

DO $migration$
DECLARE
    v_signature constant regprocedure :=
        'public.create_pos_sale(bigint,bigint,jsonb,text,numeric,bigint,text,text)'::regprocedure;
    v_definition text := pg_catalog.pg_get_functiondef(v_signature);
    v_old_literal constant text := '''Physical Store''';
    v_new_literal constant text := '''Walk-in''';
    v_occurrences integer;
BEGIN
    v_occurrences := (
        pg_catalog.length(v_definition)
        - pg_catalog.length(pg_catalog.replace(v_definition, v_old_literal, ''))
    ) / pg_catalog.length(v_old_literal);
    IF v_occurrences <> 1 THEN
        RAISE EXCEPTION 'Expected exactly one Physical Store channel literal in create_pos_sale; found %.',v_occurrences;
    END IF;
    EXECUTE pg_catalog.replace(v_definition, v_old_literal, v_new_literal);
END;
$migration$;

COMMIT;
