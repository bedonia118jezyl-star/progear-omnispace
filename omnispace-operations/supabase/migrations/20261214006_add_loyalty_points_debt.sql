
-- 1. Track outstanding points debt without allowing
--    the available balance to become negative.

ALTER TABLE public.customer_loyalty_accounts
ADD COLUMN IF NOT EXISTS points_debt integer NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'customer_loyalty_accounts_points_debt_check'
    ) THEN
        ALTER TABLE public.customer_loyalty_accounts
        ADD CONSTRAINT customer_loyalty_accounts_points_debt_check
        CHECK (points_debt >= 0);
    END IF;
END;
$$;


-- 2. Apply every ledger transaction to the account.
--    Positive points pay existing debt first.
--    Only refund reversals may create additional debt.

CREATE OR REPLACE FUNCTION public.update_loyalty_balance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_balance integer;
    v_debt integer;
    v_new_balance integer;
    v_new_debt integer;
    v_amount integer;
BEGIN
    INSERT INTO public.customer_loyalty_accounts (
        customer_id,
        points_balance,
        points_debt
    )
    VALUES (
        NEW.customer_id,
        0,
        0
    )
    ON CONFLICT (customer_id) DO NOTHING;

    SELECT points_balance, points_debt
    INTO v_balance, v_debt
    FROM public.customer_loyalty_accounts
    WHERE customer_id = NEW.customer_id
    FOR UPDATE;

    v_new_balance := v_balance;
    v_new_debt := v_debt;

    IF NEW.points_change > 0 THEN
        v_amount := NEW.points_change;

        -- Pay outstanding debt before adding spendable points.
        IF v_new_debt > 0 THEN
            IF v_amount >= v_new_debt THEN
                v_amount := v_amount - v_new_debt;
                v_new_debt := 0;
            ELSE
                v_new_debt := v_new_debt - v_amount;
                v_amount := 0;
            END IF;
        END IF;

        v_new_balance := v_new_balance + v_amount;

    ELSIF NEW.points_change < 0 THEN
        v_amount := abs(NEW.points_change);

        IF NEW.transaction_type = 'Reversal' THEN
            -- Remove available points first.
            IF v_amount >= v_new_balance THEN
                v_amount := v_amount - v_new_balance;
                v_new_balance := 0;
            ELSE
                v_new_balance := v_new_balance - v_amount;
                v_amount := 0;
            END IF;

            -- Record any unrecovered points as debt.
            v_new_debt := v_new_debt + v_amount;

        ELSE
            -- Redemptions and manual deductions cannot
            -- spend more points than are available.
            IF v_amount > v_new_balance THEN
                RAISE EXCEPTION
                    'Insufficient loyalty points for this transaction.';
            END IF;

            v_new_balance := v_new_balance - v_amount;
        END IF;
    END IF;

    UPDATE public.customer_loyalty_accounts
    SET
        points_balance = v_new_balance,
        points_debt = v_new_debt,
        updated_at = now()
    WHERE customer_id = NEW.customer_id;

    RETURN NEW;
END;
$function$;


-- 3. Reverse the entire original award after a full refund.
--    The balance trigger handles any unrecovered points as debt.

CREATE OR REPLACE FUNCTION public.reverse_loyalty_points_on_full_refund()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_earned_points integer;
BEGIN
    IF NEW.payment_status <> 'Refunded'
       OR OLD.payment_status = 'Refunded'
       OR NEW.customer_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT points_change
    INTO v_earned_points
    FROM public.customer_loyalty_transactions
    WHERE sale_id = NEW.id
      AND transaction_type = 'Earn'
    LIMIT 1;

    IF NOT FOUND OR v_earned_points <= 0 THEN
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
        -v_earned_points,
        format(
            'Full refund: reversed all %s points originally earned.',
            v_earned_points
        )
    )
    ON CONFLICT DO NOTHING;

    RETURN NEW;
END;
$function$;
