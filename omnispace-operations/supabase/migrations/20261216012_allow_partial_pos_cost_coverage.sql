BEGIN;

-- Product prices and stock continue to determine sale eligibility. FIFO cost
-- coverage is recorded per layer by migration 16010; an incomplete legacy or
-- opening-stock history must not block a valid paid POS sale. OmniSpace will
-- label a line Not tracked unless its full quantity has cost allocations.
DO $migration$
DECLARE
    v_signature constant regprocedure :=
        'public.create_pos_sale(bigint,bigint,jsonb,text,numeric,bigint,text,text)'::regprocedure;
    v_definition text := pg_catalog.pg_get_functiondef(v_signature);
BEGIN
    v_definition := pg_catalog.regexp_replace(
        v_definition,
        $pattern$IF v_layer_total < v_item\.quantity THEN\s+RAISE EXCEPTION\s+'Insufficient FIFO cost-layer quantity for variant %\.',\s+v_item\.variant_id;\s+END IF;$pattern$,
        'NULL;', 'g'
    );
    v_definition := pg_catalog.regexp_replace(
        v_definition,
        $pattern$IF v_remaining > 0 THEN\s+RAISE EXCEPTION 'FIFO cost-layer consumption failed\.';\s+END IF;$pattern$,
        'NULL;', 'g'
    );
    IF pg_catalog.strpos(v_definition, 'Insufficient FIFO cost-layer quantity') > 0
       OR pg_catalog.strpos(v_definition, 'FIFO cost-layer consumption failed.') > 0 THEN
        RAISE EXCEPTION 'POS FIFO checks differ from the reviewed source; refusing partial-cost correction.';
    END IF;
    EXECUTE v_definition;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
