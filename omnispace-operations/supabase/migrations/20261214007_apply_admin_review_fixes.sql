-- Follow-up for ProGear's 14 Dec schema review.
BEGIN;

ALTER TABLE public.sale_items
    ADD COLUMN IF NOT EXISTS discount_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.sale_items
    DROP CONSTRAINT IF EXISTS sale_items_discount_amount_check;
ALTER TABLE public.sale_items
    ADD CONSTRAINT sale_items_discount_amount_check
    CHECK (discount_amount >= 0 AND discount_amount <= subtotal);

ALTER TABLE public.returns
    ADD COLUMN IF NOT EXISTS approved_at timestamptz,
    ADD COLUMN IF NOT EXISTS return_reason text;
ALTER TABLE public.returns
    DROP CONSTRAINT IF EXISTS returns_return_reason_check;
ALTER TABLE public.returns
    ADD CONSTRAINT returns_return_reason_check CHECK (
        return_reason IS NULL OR return_reason IN (
            'Damaged', 'Defective', 'Wrong Item', 'Missing Parts',
            'Not as Described', 'Changed Mind', 'Other'
        )
    );

CREATE TABLE IF NOT EXISTS public.discount_redemption_products (
    redemption_id bigint NOT NULL REFERENCES public.discount_redemptions(id) ON DELETE RESTRICT,
    product_id bigint NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    PRIMARY KEY (redemption_id, product_id)
);
CREATE TABLE IF NOT EXISTS public.discount_redemption_brands (
    redemption_id bigint NOT NULL REFERENCES public.discount_redemptions(id) ON DELETE RESTRICT,
    brand_id bigint NOT NULL REFERENCES public.brands(id) ON DELETE RESTRICT,
    PRIMARY KEY (redemption_id, brand_id)
);
CREATE TABLE IF NOT EXISTS public.discount_redemption_departments (
    redemption_id bigint NOT NULL REFERENCES public.discount_redemptions(id) ON DELETE RESTRICT,
    department_id bigint NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
    PRIMARY KEY (redemption_id, department_id)
);

ALTER TABLE public.discount_redemption_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discount_redemption_brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discount_redemption_departments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.discount_redemption_products,
    public.discount_redemption_brands,
    public.discount_redemption_departments
FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.discount_redemption_products,
    public.discount_redemption_brands,
    public.discount_redemption_departments TO service_role;

CREATE OR REPLACE FUNCTION public.snapshot_discount_eligibility_on_redemption()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NEW.status = 'Redeemed' AND OLD.status IS DISTINCT FROM 'Redeemed' THEN
        INSERT INTO public.discount_redemption_products (redemption_id, product_id)
        SELECT NEW.id, product_id FROM public.discount_code_products
        WHERE discount_code_id = NEW.discount_code_id ON CONFLICT DO NOTHING;
        INSERT INTO public.discount_redemption_brands (redemption_id, brand_id)
        SELECT NEW.id, brand_id FROM public.discount_code_brands
        WHERE discount_code_id = NEW.discount_code_id ON CONFLICT DO NOTHING;
        INSERT INTO public.discount_redemption_departments (redemption_id, department_id)
        SELECT NEW.id, department_id FROM public.discount_code_departments
        WHERE discount_code_id = NEW.discount_code_id ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS snapshot_discount_eligibility_on_redemption_trigger ON public.discount_redemptions;
CREATE TRIGGER snapshot_discount_eligibility_on_redemption_trigger
AFTER UPDATE OF status ON public.discount_redemptions
FOR EACH ROW EXECUTE FUNCTION public.snapshot_discount_eligibility_on_redemption();

-- The existing return RPC accepts a category through its legacy reason
-- argument. Move that value into the explicit sync column and keep notes private.
CREATE OR REPLACE FUNCTION public.copy_return_reason_to_sync_column()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF NEW.return_reason IS NULL AND NEW.reason IS NOT NULL THEN
        NEW.return_reason := NEW.reason;
        NEW.reason := NULL;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS copy_return_reason_to_sync_column_trigger ON public.returns;
CREATE TRIGGER copy_return_reason_to_sync_column_trigger
BEFORE INSERT ON public.returns
FOR EACH ROW EXECUTE FUNCTION public.copy_return_reason_to_sync_column();

CREATE OR REPLACE FUNCTION public.set_return_approved_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF NEW.status = 'Approved' AND OLD.status IS DISTINCT FROM 'Approved' THEN
        NEW.approved_at := COALESCE(NEW.approved_at, now());
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS set_return_approved_at_trigger ON public.returns;
CREATE TRIGGER set_return_approved_at_trigger
BEFORE UPDATE OF status ON public.returns
FOR EACH ROW EXECUTE FUNCTION public.set_return_approved_at();

CREATE OR REPLACE FUNCTION public.enforce_sale_refund_ceiling()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_sale_id bigint;
    v_paid numeric(12,2);
    v_refunded numeric(12,2);
BEGIN
    IF NEW.status <> 'Successful'
       OR (TG_OP = 'UPDATE' AND OLD.status = 'Successful') THEN
        RETURN NEW;
    END IF;
    SELECT sale_id INTO v_sale_id FROM public.payment_transactions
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
DROP TRIGGER IF EXISTS enforce_sale_refund_ceiling_trigger ON public.refund_transactions;
CREATE TRIGGER enforce_sale_refund_ceiling_trigger
BEFORE INSERT OR UPDATE OF status, amount ON public.refund_transactions
FOR EACH ROW EXECUTE FUNCTION public.enforce_sale_refund_ceiling();

REVOKE ALL ON public.customer_wishlists, public.product_reviews,
    public.customer_loyalty_accounts, public.customer_loyalty_transactions
FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.customer_wishlists TO authenticated;
REVOKE ALL ON SEQUENCE public.customer_wishlists_id_seq,
    public.product_reviews_id_seq,
    public.customer_loyalty_transactions_id_seq
FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.customer_wishlists_id_seq,
    public.product_reviews_id_seq TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_reviews TO authenticated;
GRANT SELECT ON public.product_reviews TO anon;
GRANT SELECT ON public.customer_loyalty_accounts,
    public.customer_loyalty_transactions TO authenticated;
GRANT ALL ON public.customer_wishlists, public.product_reviews,
    public.customer_loyalty_accounts, public.customer_loyalty_transactions
TO service_role;
GRANT ALL ON SEQUENCE public.customer_wishlists_id_seq,
    public.product_reviews_id_seq,
    public.customer_loyalty_transactions_id_seq TO service_role;

COMMIT;
