
BEGIN;

-- =============================================================
-- Migration 027: Online Payment Lifecycle
-- =============================================================

-- -------------------------------------------------------------
-- 1. CONFIRM ONLINE PAYMENT
-- -------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.confirm_online_payment(
    p_payment_transaction_id bigint,
    p_reference_number text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    v_payment public.payment_transactions%ROWTYPE;
    v_sale public.sales%ROWTYPE;
BEGIN
    SELECT *
    INTO v_payment
    FROM public.payment_transactions
    WHERE id = p_payment_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment transaction not found.';
    END IF;

    IF v_payment.status = 'Successful' THEN
        RETURN true;
    END IF;

    IF v_payment.status <> 'Pending' THEN
        RAISE EXCEPTION 'Payment is no longer pending.';
    END IF;

    IF v_payment.expires_at IS NOT NULL
       AND v_payment.expires_at <= now() THEN
        RAISE EXCEPTION 'Payment has expired.';
    END IF;

    SELECT *
    INTO v_sale
    FROM public.sales
    WHERE id = v_payment.sale_id
    FOR UPDATE;

    IF NOT FOUND OR v_sale.sales_channel <> 'Online' THEN
        RAISE EXCEPTION 'Online order not found.';
    END IF;

    IF v_sale.status = 'Cancelled'
       OR v_sale.payment_status <> 'Unpaid' THEN
        RAISE EXCEPTION 'Order cannot accept this payment.';
    END IF;

    UPDATE public.payment_transactions
    SET status = 'Successful',
        paid_at = now(),
        reference_number = COALESCE(
            NULLIF(btrim(p_reference_number), ''),
            reference_number
        ),
        expires_at = NULL
    WHERE id = p_payment_transaction_id;

    UPDATE public.sales
    SET payment_status = 'Paid',
        status = CASE
            WHEN status = 'Pending' THEN 'Confirmed'
            ELSE status
        END
    WHERE id = v_sale.id;

    -- Successful payment keeps the stock reservation,
    -- but removes its payment-expiration deadline.
    UPDATE public.inventory_reservations
    SET expires_at = NULL
    WHERE sale_id = v_sale.id
      AND status = 'Active';

    PERFORM public.finalize_discount_redemption(
        v_sale.id,
        'Redeemed'
    );

    RETURN true;
END;
$function$;


-- -------------------------------------------------------------
-- 2. RELEASE AN UNPAID ONLINE ORDER
-- -------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.release_online_order_payment(
    p_payment_transaction_id bigint,
    p_terminal_status text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    v_payment public.payment_transactions%ROWTYPE;
    v_sale public.sales%ROWTYPE;
    v_fulfillment public.order_fulfillments%ROWTYPE;
BEGIN
    IF p_terminal_status NOT IN ('Failed', 'Expired') THEN
        RAISE EXCEPTION 'Invalid terminal payment status.';
    END IF;

    SELECT *
    INTO v_payment
    FROM public.payment_transactions
    WHERE id = p_payment_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment transaction not found.';
    END IF;

    IF v_payment.status = p_terminal_status THEN
        RETURN true;
    END IF;

    IF v_payment.status <> 'Pending' THEN
        RAISE EXCEPTION 'Payment is already finalized.';
    END IF;

    SELECT *
    INTO v_sale
    FROM public.sales
    WHERE id = v_payment.sale_id
    FOR UPDATE;

    IF NOT FOUND OR v_sale.sales_channel <> 'Online' THEN
        RAISE EXCEPTION 'Online order not found.';
    END IF;

    IF v_sale.payment_status = 'Paid'
       OR v_sale.status = 'Cancelled' THEN
        RAISE EXCEPTION 'Order cannot be released.';
    END IF;

    UPDATE public.payment_transactions
    SET status = p_terminal_status,
        expires_at = NULL
    WHERE id = p_payment_transaction_id;

    -- Lock active reservations before releasing stock.
    PERFORM id
    FROM public.inventory_reservations
    WHERE sale_id = v_sale.id
      AND status = 'Active'
    ORDER BY location_id, variant_id
    FOR UPDATE;

    -- Restore the reserved quantity.
    UPDATE public.inventory_stock AS stock
    SET quantity_reserved = stock.quantity_reserved - released.quantity,
        updated_at = now()
    FROM (
        SELECT location_id, variant_id, SUM(quantity)::integer AS quantity
        FROM public.inventory_reservations
        WHERE sale_id = v_sale.id
          AND status = 'Active'
        GROUP BY location_id, variant_id
    ) AS released
    WHERE stock.location_id = released.location_id
      AND stock.variant_id = released.variant_id
      AND stock.quantity_reserved >= released.quantity;

    IF EXISTS (
        SELECT 1
        FROM public.inventory_reservations AS reservation
        LEFT JOIN public.inventory_stock AS stock
          ON stock.location_id = reservation.location_id
         AND stock.variant_id = reservation.variant_id
        WHERE reservation.sale_id = v_sale.id
          AND reservation.status = 'Active'
          AND (
              stock.variant_id IS NULL
              OR stock.quantity_reserved < 0
          )
    ) THEN
        RAISE EXCEPTION 'Unable to release reserved inventory.';
    END IF;

    UPDATE public.inventory_reservations
    SET status = CASE
            WHEN p_terminal_status = 'Expired'
                THEN 'Expired'
            ELSE 'Released'
        END,
        released_at = now()
    WHERE sale_id = v_sale.id
      AND status = 'Active';

    -- Release any reserved discount.
    PERFORM public.finalize_discount_redemption(
        v_sale.id,
        'Released'
    );

    UPDATE public.sales
    SET status = 'Cancelled'
    WHERE id = v_sale.id;

    SELECT *
    INTO v_fulfillment
    FROM public.order_fulfillments
    WHERE sale_id = v_sale.id
    FOR UPDATE;

    IF FOUND AND v_fulfillment.status <> 'Cancelled' THEN

        UPDATE public.order_fulfillments
        SET status = 'Cancelled'
        WHERE id = v_fulfillment.id;

        INSERT INTO public.order_fulfillment_history (
            fulfillment_id,
            previous_location_id,
            new_location_id,
            previous_status,
            new_status,
            event_type,
            notes
        ) VALUES (
            v_fulfillment.id,
            v_fulfillment.location_id,
            v_fulfillment.location_id,
            v_fulfillment.status,
            'Cancelled',
            'Cancelled',
            'Order cancelled because payment was ' ||
                lower(p_terminal_status) || '.'
        );
    END IF;

    RETURN true;
END;
$function$;


-- -------------------------------------------------------------
-- 3. PAYMENT FAILURE
-- -------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fail_online_payment(
    p_payment_transaction_id bigint
)
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $function$
    SELECT public.release_online_order_payment(
        p_payment_transaction_id,
        'Failed'
    );
$function$;


-- -------------------------------------------------------------
-- 4. PAYMENT EXPIRATION
-- -------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.expire_online_payment(
    p_payment_transaction_id bigint
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    v_expires_at timestamptz;
    v_status text;
BEGIN
    SELECT expires_at, status
    INTO v_expires_at, v_status
    FROM public.payment_transactions
    WHERE id = p_payment_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment transaction not found.';
    END IF;

    IF v_status = 'Expired' THEN
        RETURN true;
    END IF;

    IF v_status <> 'Pending' THEN
        RETURN false;
    END IF;

    IF v_expires_at IS NULL OR v_expires_at > now() THEN
        RETURN false;
    END IF;

    RETURN public.release_online_order_payment(
        p_payment_transaction_id,
        'Expired'
    );
END;
$function$;


-- -------------------------------------------------------------
-- 5. PROCESS EXPIRED ONLINE PAYMENTS IN BATCHES
-- -------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.process_expired_online_payments(
    p_limit integer DEFAULT 100
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    v_payment_id bigint;
    v_processed integer := 0;
BEGIN
    IF p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 THEN
        RAISE EXCEPTION 'Batch limit must be between 1 and 1000.';
    END IF;

    FOR v_payment_id IN
        SELECT id
        FROM public.payment_transactions
        WHERE status = 'Pending'
          AND expires_at IS NOT NULL
          AND expires_at <= now()
        ORDER BY expires_at, id
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    LOOP
        IF public.expire_online_payment(v_payment_id) THEN
            v_processed := v_processed + 1;
        END IF;
    END LOOP;

    RETURN v_processed;
END;
$function$;


-- -------------------------------------------------------------
-- 6. FUNCTION PERMISSIONS
-- -------------------------------------------------------------

REVOKE ALL ON FUNCTION public.confirm_online_payment(bigint, text)
    FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.release_online_order_payment(bigint, text)
    FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.fail_online_payment(bigint)
    FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.expire_online_payment(bigint)
    FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.process_expired_online_payments(integer)
    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.confirm_online_payment(bigint, text)
    TO service_role;

GRANT EXECUTE ON FUNCTION public.release_online_order_payment(bigint, text)
    TO service_role;

GRANT EXECUTE ON FUNCTION public.fail_online_payment(bigint)
    TO service_role;

GRANT EXECUTE ON FUNCTION public.expire_online_payment(bigint)
    TO service_role;

GRANT EXECUTE ON FUNCTION public.process_expired_online_payments(integer)
    TO service_role;

COMMIT;
