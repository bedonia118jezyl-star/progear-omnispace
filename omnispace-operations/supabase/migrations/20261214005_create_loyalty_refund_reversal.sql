-- Allow only one refund reversal per sale.
CREATE UNIQUE INDEX IF NOT EXISTS
    idx_loyalty_one_reversal_per_sale
ON public.customer_loyalty_transactions (sale_id)
WHERE transaction_type = 'Reversal'
  AND sale_id IS NOT NULL;


CREATE OR REPLACE FUNCTION public.reverse_loyalty_points_on_full_refund()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_earned_points integer;
    v_current_balance integer;
    v_points_to_reverse integer;
BEGIN
    -- Only process a transition to fully refunded.
    IF NEW.payment_status <> 'Refunded'
       OR OLD.payment_status = 'Refunded'
       OR NEW.customer_id IS NULL THEN
        RETURN NEW;
    END IF;

    -- Find the points originally earned from this sale.
    SELECT points_change
    INTO v_earned_points
    FROM public.customer_loyalty_transactions
    WHERE sale_id = NEW.id
      AND transaction_type = 'Earn'
    LIMIT 1;

    IF NOT FOUND OR v_earned_points <= 0 THEN
        RETURN NEW;
    END IF;

    -- Lock the account before calculating the reversal.
    SELECT points_balance
    INTO v_current_balance
    FROM public.customer_loyalty_accounts
    WHERE customer_id = NEW.customer_id
    FOR UPDATE;

    v_points_to_reverse := LEAST(
        v_earned_points,
        GREATEST(COALESCE(v_current_balance, 0), 0)
    );

    -- Never allow a negative loyalty balance.
    IF v_points_to_reverse <= 0 THEN
        RETURN NEW;
    END IF;

    INSERT INTO public.customer_loyalty_transactions (
        customer_id,
        sale_id,
        transaction_type,
        points_change,
        description
    )
    VALUES (
        NEW.customer_id,
        NEW.id,
        'Reversal',
        -v_points_to_reverse,
        format(
            'Full refund: reversed %s of %s earned points.',
            v_points_to_reverse,
            v_earned_points
        )
    )
    ON CONFLICT DO NOTHING;

    RETURN NEW;
END;
$$;


CREATE TRIGGER reverse_loyalty_points_on_full_refund_trigger
AFTER UPDATE OF payment_status
ON public.sales
FOR EACH ROW
EXECUTE FUNCTION public.reverse_loyalty_points_on_full_refund();