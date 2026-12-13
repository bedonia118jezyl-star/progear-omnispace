CREATE OR REPLACE FUNCTION public.award_loyalty_points_on_completion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_eligible_amount numeric(12,2);
    v_points integer;
BEGIN
    IF NEW.status <> 'Completed' OR NEW.customer_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE'
       AND OLD.status = 'Completed' THEN
        RETURN NEW;
    END IF;

    IF NEW.payment_status = 'Refunded' THEN
        RETURN NEW;
    END IF;

    -- Exclude discounts, delivery fees, and tax.
    v_eligible_amount := GREATEST(
        COALESCE(NEW.subtotal, 0)
        - COALESCE(NEW.discount, 0),
        0
    );

    -- 1 point per ₱100 spent.
    v_points := FLOOR(v_eligible_amount / 100)::integer;

    IF v_points > 0 THEN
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
            'Earn',
            v_points,
            'Points earned from completed sale'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER award_loyalty_points_on_completion_trigger
AFTER INSERT OR UPDATE OF status
ON public.sales
FOR EACH ROW
EXECUTE FUNCTION public.award_loyalty_points_on_completion();