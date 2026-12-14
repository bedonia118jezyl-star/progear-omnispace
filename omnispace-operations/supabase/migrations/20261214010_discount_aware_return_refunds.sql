BEGIN;

-- Keep partial-return refund limits aligned with discounts recorded per sale item.
-- Update only the intended expression in the deployed function, preserving its
-- current validation, permissions, and refund transaction behavior.
DO $$
DECLARE
    v_definition text;
    v_old text := '(si.subtotal / NULLIF(si.quantity, 0))';
    v_new text := '((si.subtotal - si.discount_amount) / NULLIF(si.quantity, 0))';
BEGIN
    SELECT pg_get_functiondef(
        'public.process_return_refund(bigint,bigint,numeric,text,bigint,text,text)'::regprocedure
    ) INTO v_definition;

    IF position(v_new IN v_definition) > 0 THEN
        RETURN;
    END IF;
    IF position(v_old IN v_definition) = 0 THEN
        RAISE EXCEPTION 'Expected process_return_refund subtotal expression not found.';
    END IF;

    EXECUTE replace(v_definition, v_old, v_new);
END;
$$;

COMMIT;
