BEGIN;

-- Keep each redeemed code's line discount recorded on its sale items.
-- The existing create_online_order function creates sale_items before the
-- discount redemption, so this trigger fills the line allocations afterward.
CREATE OR REPLACE FUNCTION public.allocate_discount_to_sale_items()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_discount numeric(12,2);
    v_eligible_total numeric(12,2);
    v_last_item_id bigint;
    v_assigned numeric(12,2) := 0;
    v_base numeric(12,2);
    v_item record;
BEGIN
    SELECT COALESCE(s.discount, 0) INTO v_discount
    FROM public.sales s WHERE s.id = NEW.sale_id;
    IF v_discount <= 0 THEN RETURN NEW; END IF;

    SELECT ROUND(COALESCE(SUM(si.subtotal), 0), 2), MAX(si.id)
    INTO v_eligible_total, v_last_item_id
    FROM public.sale_items si
    JOIN public.product_variants pv ON pv.id = si.variant_id
    JOIN public.products p ON p.id = pv.product_id
    JOIN public.discount_codes dc ON dc.id = NEW.discount_code_id
    WHERE si.sale_id = NEW.sale_id
      AND (dc.scope = 'Order-wide'
        OR EXISTS (SELECT 1 FROM public.discount_code_products dp WHERE dp.discount_code_id = dc.id AND dp.product_id = p.id)
        OR EXISTS (SELECT 1 FROM public.discount_code_brands db WHERE db.discount_code_id = dc.id AND db.brand_id = p.brand_id)
        OR EXISTS (SELECT 1 FROM public.discount_code_departments dd WHERE dd.discount_code_id = dc.id AND dd.department_id = p.department_id));
    IF v_eligible_total <= 0 THEN RETURN NEW; END IF;
    v_discount := LEAST(v_discount, v_eligible_total);

    FOR v_item IN
        SELECT si.id, si.subtotal
        FROM public.sale_items si
        JOIN public.product_variants pv ON pv.id = si.variant_id
        JOIN public.products p ON p.id = pv.product_id
        JOIN public.discount_codes dc ON dc.id = NEW.discount_code_id
        WHERE si.sale_id = NEW.sale_id
          AND (dc.scope = 'Order-wide'
            OR EXISTS (SELECT 1 FROM public.discount_code_products dp WHERE dp.discount_code_id = dc.id AND dp.product_id = p.id)
            OR EXISTS (SELECT 1 FROM public.discount_code_brands db WHERE db.discount_code_id = dc.id AND db.brand_id = p.brand_id)
            OR EXISTS (SELECT 1 FROM public.discount_code_departments dd WHERE dd.discount_code_id = dc.id AND dd.department_id = p.department_id))
        ORDER BY si.id
    LOOP
        v_base := TRUNC(v_discount * v_item.subtotal / v_eligible_total, 2);
        IF v_item.id = v_last_item_id THEN v_base := v_discount - v_assigned; END IF;
        UPDATE public.sale_items SET discount_amount = v_base WHERE id = v_item.id;
        v_assigned := v_assigned + v_base;
    END LOOP;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.allocate_discount_to_sale_items() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.snapshot_discount_eligibility_on_redemption() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.copy_return_reason_to_sync_column() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_return_approved_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_sale_refund_ceiling() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS allocate_discount_to_sale_items_trigger ON public.discount_redemptions;
CREATE TRIGGER allocate_discount_to_sale_items_trigger
AFTER INSERT ON public.discount_redemptions
FOR EACH ROW EXECUTE FUNCTION public.allocate_discount_to_sale_items();

COMMIT;
