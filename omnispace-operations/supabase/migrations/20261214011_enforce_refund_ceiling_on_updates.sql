BEGIN;

-- Recheck every successful refund mutation so an existing refund cannot be
-- increased or reassigned to bypass the sale-level paid-amount ceiling.
CREATE OR REPLACE FUNCTION public.enforce_sale_refund_ceiling()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_sale_id bigint;
    v_paid numeric(12,2);
    v_refunded numeric(12,2);
BEGIN
    IF NEW.status <> 'Successful' THEN RETURN NEW; END IF;

    SELECT sale_id INTO v_sale_id
    FROM public.payment_transactions
    WHERE id = NEW.payment_transaction_id;
    IF v_sale_id IS NULL THEN
        RAISE EXCEPTION 'Refund payment transaction not found.';
    END IF;

    PERFORM 1 FROM public.sales WHERE id = v_sale_id FOR UPDATE;
    SELECT COALESCE(SUM(amount), 0) INTO v_paid
    FROM public.payment_transactions
    WHERE sale_id = v_sale_id AND status = 'Successful';
    SELECT COALESCE(SUM(amount), 0) INTO v_refunded
    FROM public.refund_transactions
    WHERE payment_transaction_id IN (
        SELECT id FROM public.payment_transactions WHERE sale_id = v_sale_id
    ) AND status = 'Successful'
      AND (TG_OP = 'INSERT' OR id <> NEW.id);

    IF v_refunded + NEW.amount > v_paid THEN
        RAISE EXCEPTION
            'Total refunds cannot exceed the amount paid. Remaining refundable amount: %.',
            GREATEST(v_paid - v_refunded, 0);
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_sale_refund_ceiling() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS enforce_sale_refund_ceiling_trigger ON public.refund_transactions;
CREATE TRIGGER enforce_sale_refund_ceiling_trigger
BEFORE INSERT OR UPDATE OF status, amount, payment_transaction_id
ON public.refund_transactions
FOR EACH ROW EXECUTE FUNCTION public.enforce_sale_refund_ceiling();

COMMIT;
