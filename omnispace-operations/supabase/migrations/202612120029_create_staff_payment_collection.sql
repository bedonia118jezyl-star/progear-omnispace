
BEGIN;

-- ============================================================
-- MIGRATION 030: STAFF PAYMENT COLLECTION
-- ============================================================

CREATE OR REPLACE FUNCTION public.record_offline_payment_collection(
    p_payment_transaction_id bigint,
    p_recorded_by bigint,
    p_reference_number text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_payment public.payment_transactions%ROWTYPE;
    v_sale public.sales%ROWTYPE;
BEGIN
    -- Lock payment transaction.
    SELECT *
    INTO v_payment
    FROM public.payment_transactions
    WHERE id = p_payment_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment transaction not found.';
    END IF;

    IF v_sale.sales_channel <> 'Online' THEN
        RAISE EXCEPTION 'Only online orders can use this collection workflow.';
    END IF;

    -- Only offline payment methods are accepted.
    IF v_payment.payment_method NOT IN ('Cash', 'COD') THEN
        RAISE EXCEPTION 'Only Cash and COD payments can be collected by staff.';
    END IF;

    -- Payment must still be pending.
    IF v_payment.status <> 'Pending' THEN
        RAISE EXCEPTION 'Payment transaction is no longer pending.';
    END IF;

    -- Lock associated sale.
    SELECT *
    INTO v_sale
    FROM public.sales
    WHERE id = v_payment.sale_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Associated order not found.';
    END IF;

    IF v_sale.status = 'Cancelled' THEN
        RAISE EXCEPTION 'Cancelled orders cannot receive payment.';
    END IF;

    IF v_sale.payment_status <> 'Unpaid' THEN
        RAISE EXCEPTION 'Order is not awaiting payment.';
    END IF;

    -- Confirm that the staff member exists and is active.
    IF NOT EXISTS (
        SELECT 1
        FROM public.staff
        WHERE id = p_recorded_by
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Active staff member not found.';
    END IF;

    -- Record actual payment collection.
    UPDATE public.payment_transactions
    SET status = 'Successful',
        paid_at = now(),
        recorded_by = p_recorded_by,
        reference_number = COALESCE(
            NULLIF(btrim(p_reference_number), ''),
            reference_number
        ),
        expires_at = NULL
    WHERE id = p_payment_transaction_id;

    UPDATE public.sales
    SET payment_status = 'Paid'
    WHERE id = v_sale.id;

    -- Keep active reservations; remove payment expiration.
    UPDATE public.inventory_reservations
    SET expires_at = NULL
    WHERE sale_id = v_sale.id
      AND status = 'Active';

    RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.record_offline_payment_collection(bigint, bigint, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.record_offline_payment_collection(bigint, bigint, text)
TO service_role;

COMMIT;
