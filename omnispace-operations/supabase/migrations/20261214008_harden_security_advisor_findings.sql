-- Tighten direct access reported by Supabase Security Advisor.
-- These functions are internal trigger/event-trigger handlers; callers do not
-- need EXECUTE grants to fire their attached triggers.
BEGIN;

REVOKE ALL ON FUNCTION public.award_loyalty_points_on_completion()
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reverse_loyalty_points_on_full_refund()
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rls_auto_enable()
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_product_variant_stock()
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_loyalty_balance()
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_product_review_purchase()
    FROM PUBLIC, anon, authenticated;

-- RLS enforces row ownership; table grants are narrowed to each feature's
-- intended customer-facing operations.
REVOKE ALL ON TABLE
    public.customer_wishlists,
    public.product_reviews,
    public.customer_loyalty_accounts,
    public.customer_loyalty_transactions
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON SEQUENCE
    public.customer_wishlists_id_seq,
    public.product_reviews_id_seq,
    public.customer_loyalty_transactions_id_seq
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, DELETE ON public.customer_wishlists TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.customer_wishlists_id_seq TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_reviews TO authenticated;
GRANT SELECT ON public.product_reviews TO anon;
GRANT USAGE, SELECT ON SEQUENCE public.product_reviews_id_seq TO authenticated;

GRANT SELECT ON
    public.customer_loyalty_accounts,
    public.customer_loyalty_transactions
TO authenticated;

GRANT ALL ON
    public.customer_wishlists,
    public.product_reviews,
    public.customer_loyalty_accounts,
    public.customer_loyalty_transactions
TO service_role;

GRANT ALL ON SEQUENCE
    public.customer_wishlists_id_seq,
    public.product_reviews_id_seq,
    public.customer_loyalty_transactions_id_seq
TO service_role;

COMMIT;
