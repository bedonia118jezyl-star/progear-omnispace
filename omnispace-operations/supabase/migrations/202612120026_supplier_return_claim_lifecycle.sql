
-- ============================================================
-- MIGRATION 026: SUPPLIER RETURN CLAIM LIFECYCLE
-- ============================================================

BEGIN;

-- ============================================================
-- 1. CREATE SUPPLIER RETURN CLAIM
-- ============================================================

CREATE OR REPLACE FUNCTION public.create_supplier_return_claim(
    p_disposition_id bigint,
    p_supplier_id bigint,
    p_claim_type text,
    p_claim_amount numeric DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_claim_id bigint;
    v_claim_number text;
BEGIN
    IF p_claim_type NOT IN ('Replacement', 'Credit Memo') THEN
        RAISE EXCEPTION 'Invalid supplier claim type.';
    END IF;

    IF p_claim_amount IS NOT NULL AND p_claim_amount <= 0 THEN
        RAISE EXCEPTION 'Claim amount must be greater than zero.';
    END IF;

    IF p_claim_type = 'Credit Memo'
       AND p_claim_amount IS NULL THEN
        RAISE EXCEPTION 'Credit Memo claims require an amount.';
    END IF;

    -- Lock and validate the disposition.
    PERFORM 1
    FROM public.return_dispositions d
    JOIN public.return_inspections i
        ON i.id = d.inspection_id
    WHERE d.id = p_disposition_id
      AND d.disposition_type = 'Return to Vendor'
      AND i.grade = 'C'
      AND i.responsibility = 'Manufacturing Defect'
      AND i.return_eligibility = 'Eligible'
    FOR UPDATE OF d;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'A valid Grade C manufacturing-defect Return to Vendor disposition is required.';
    END IF;

    INSERT INTO public.supplier_return_claims (
        disposition_id,
        supplier_id,
        claim_type,
        claim_amount,
        status
    )
    VALUES (
        p_disposition_id,
        p_supplier_id,
        p_claim_type,
        p_claim_amount,
        'Pending'
    )
    RETURNING id INTO v_claim_id;

    v_claim_number :=
        'SRC-' ||
        to_char(CURRENT_DATE, 'YYYYMMDD') ||
        '-' ||
        lpad(v_claim_id::text, 6, '0');

    UPDATE public.supplier_return_claims
    SET
        claim_number = v_claim_number,
        updated_at = now()
    WHERE id = v_claim_id;

    RETURN v_claim_id;
END;
$$;


-- ============================================================
-- 2. SUBMIT CLAIM TO SUPPLIER
-- ============================================================

CREATE OR REPLACE FUNCTION public.submit_supplier_return_claim(
    p_claim_id bigint
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.supplier_return_claims
    SET
        status = 'Submitted',
        updated_at = now()
    WHERE id = p_claim_id
      AND status = 'Pending';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Supplier claim not found or not in Pending status.';
    END IF;

    RETURN p_claim_id;
END;
$$;


-- ============================================================
-- 3. RECORD SUPPLIER DECISION
-- ============================================================

CREATE OR REPLACE FUNCTION public.record_supplier_return_claim_decision(
    p_claim_id bigint,
    p_approved boolean,
    p_resolution_notes text DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.supplier_return_claims
    SET
        status = CASE
            WHEN p_approved THEN 'Approved'
            ELSE 'Rejected'
        END,
        resolution_notes = p_resolution_notes,
        updated_at = now()
    WHERE id = p_claim_id
      AND status = 'Submitted';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Supplier claim not found or not in Submitted status.';
    END IF;

    RETURN p_claim_id;
END;
$$;


-- ============================================================
-- 4. RESOLVE APPROVED CLAIM
-- ============================================================

CREATE OR REPLACE FUNCTION public.resolve_supplier_return_claim(
    p_claim_id bigint,
    p_resolution_notes text
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_resolution_notes IS NULL
       OR btrim(p_resolution_notes) = '' THEN
        RAISE EXCEPTION
            'Resolution notes are required.';
    END IF;

    UPDATE public.supplier_return_claims
    SET
        status = 'Resolved',
        resolution_notes = p_resolution_notes,
        updated_at = now()
    WHERE id = p_claim_id
      AND status = 'Approved';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Only approved supplier claims can be resolved.';
    END IF;

    RETURN p_claim_id;
END;
$$;


-- ============================================================
-- 5. RESTRICT FUNCTION EXECUTION
-- ============================================================

REVOKE ALL ON FUNCTION
    public.create_supplier_return_claim(
        bigint, bigint, text, numeric
    )
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION
    public.submit_supplier_return_claim(bigint)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION
    public.record_supplier_return_claim_decision(
        bigint, boolean, text
    )
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION
    public.resolve_supplier_return_claim(bigint, text)
FROM PUBLIC, anon, authenticated;


GRANT EXECUTE ON FUNCTION
    public.create_supplier_return_claim(
        bigint, bigint, text, numeric
    )
TO service_role;

GRANT EXECUTE ON FUNCTION
    public.submit_supplier_return_claim(bigint)
TO service_role;

GRANT EXECUTE ON FUNCTION
    public.record_supplier_return_claim_decision(
        bigint, boolean, text
    )
TO service_role;

GRANT EXECUTE ON FUNCTION
    public.resolve_supplier_return_claim(bigint, text)
TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
