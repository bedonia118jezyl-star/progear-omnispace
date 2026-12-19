BEGIN;

-- Supersedes the unaccepted draft migrations 20261216001 and 20261216002 for
-- clean reconstruction. Those original files/checksums are preserved under
-- supabase/superseded_drafts/ and remain recorded in the prior local ledger.
-- This migration intentionally does not alter default ACLs: every sensitive
-- routine below receives explicit ACLs and future routines must do the same.

ALTER TABLE public.courier_damage_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refund_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_condition_inventory_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_disposition_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_dispositions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_item_cost_layer_restorations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_receipt_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_item_cost_layers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_return_claims ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE
    public.courier_damage_claims,
    public.refund_transactions,
    public.return_condition_inventory_stock,
    public.return_disposition_ledger,
    public.return_dispositions,
    public.return_inspections,
    public.return_item_cost_layer_restorations,
    public.return_receipt_items,
    public.return_receipts,
    public.sale_item_cost_layers,
    public.supplier_return_claims
FROM PUBLIC, anon, authenticated, service_role;

-- Table ACLs do not imply column ACLs. Clear separate grants on every column.
DO $migration$
DECLARE
    v_table text;
    v_column text;
    v_role text;
    v_privilege text;
BEGIN
    FOREACH v_table IN ARRAY ARRAY[
        'courier_damage_claims', 'refund_transactions',
        'return_condition_inventory_stock', 'return_disposition_ledger',
        'return_dispositions', 'return_inspections',
        'return_item_cost_layer_restorations', 'return_receipt_items',
        'return_receipts', 'sale_item_cost_layers', 'supplier_return_claims'
    ] LOOP
        FOR v_column IN
            SELECT a.attname
            FROM pg_attribute a
            WHERE a.attrelid = to_regclass('public.' || quote_ident(v_table))
              AND a.attnum > 0 AND NOT a.attisdropped
        LOOP
            FOREACH v_role IN ARRAY ARRAY['PUBLIC', 'anon', 'authenticated', 'service_role'] LOOP
                FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'] LOOP
                    EXECUTE format(
                        'REVOKE %s (%I) ON TABLE public.%I FROM %s',
                        v_privilege, v_column, v_table, v_role
                    );
                END LOOP;
            END LOOP;
        END LOOP;
    END LOOP;
END;
$migration$;

-- Direct backend reads found in payment/cancellation/report services.
-- Writes to these records use reviewed transactional RPCs and triggers.
GRANT SELECT ON TABLE
    public.refund_transactions,
    public.return_item_cost_layer_restorations,
    public.sale_item_cost_layers
TO service_role;

-- No direct backend insert targets these tables; their owned sequences are
-- therefore not granted to service_role or browser roles.
DO $migration$
DECLARE
    v_sequence regclass;
    v_role text;
BEGIN
    FOR v_sequence IN
        SELECT DISTINCT seq.oid::regclass
        FROM pg_class AS table_rel
        JOIN pg_namespace AS table_ns ON table_ns.oid = table_rel.relnamespace
        JOIN pg_depend AS dep
          ON dep.refobjid = table_rel.oid
         AND dep.refclassid = 'pg_class'::regclass
         AND dep.classid = 'pg_class'::regclass
         AND dep.deptype IN ('a', 'i')
        JOIN pg_class AS seq ON seq.oid = dep.objid AND seq.relkind = 'S'
        WHERE table_ns.nspname = 'public'
          AND table_rel.relname = ANY (ARRAY[
              'courier_damage_claims', 'refund_transactions',
              'return_condition_inventory_stock', 'return_disposition_ledger',
              'return_dispositions', 'return_inspections',
              'return_item_cost_layer_restorations', 'return_receipt_items',
              'return_receipts', 'sale_item_cost_layers', 'supplier_return_claims'
          ])
    LOOP
        FOREACH v_role IN ARRAY ARRAY['PUBLIC', 'anon', 'authenticated', 'service_role'] LOOP
            EXECUTE format('REVOKE ALL PRIVILEGES ON SEQUENCE %s FROM %s', v_sequence, v_role);
        END LOOP;
    END LOOP;
END;
$migration$;

-- Exact reviewed public SECURITY DEFINER inventory. No blanket function
-- revocation and no unrelated overloads are touched.
REVOKE EXECUTE ON FUNCTION
    public.allocate_discount_to_sale_items(),
    public.approve_return(bigint),
    public.award_loyalty_points_on_completion(),
    public.complete_order_cancellation_refund(bigint, bigint, text, text),
    public.create_return_request(bigint, jsonb, text, text),
    public.create_supplier_return_claim(bigint, bigint, text, numeric),
    public.enforce_sale_refund_ceiling(),
    public.has_staff_role(text[]),
    public.initialize_location_inventory(),
    public.initialize_variant_inventory(),
    public.is_active_staff(),
    public.owns_customer_record(bigint),
    public.process_order_cancellation(bigint, bigint, boolean, text, text),
    public.process_return_disposition(bigint, text, bigint, bigint, numeric, text),
    public.process_return_item_disposition(bigint, text, boolean, bigint, bigint),
    public.process_return_refund(bigint, bigint, numeric, text, bigint, text, text),
    public.protect_last_active_staff_admin(),
    public.receive_return_item(bigint, bigint, text, text, bigint, text, text),
    public.record_offline_payment_collection(bigint, bigint, text),
    public.record_return_inspection(bigint, text, text, text, text, bigint, text[], boolean),
    public.record_supplier_return_claim_decision(bigint, boolean, text),
    public.reject_return(bigint, text),
    public.request_order_cancellation(bigint, text, bigint),
    public.resolve_supplier_return_claim(bigint, text),
    public.reverse_loyalty_points_on_full_refund(),
    public.rls_auto_enable(),
    public.snapshot_discount_eligibility_on_redemption(),
    public.submit_supplier_return_claim(bigint),
    public.sync_customer_auth_profile(),
    public.sync_product_variant_stock(),
    public.update_loyalty_balance(),
    public.update_order_fulfillment(bigint, text, bigint, text, text),
    public.validate_product_review_purchase()
FROM PUBLIC, anon, authenticated, service_role;

-- Authenticated policy helpers remain callable only by authenticated sessions.
GRANT EXECUTE ON FUNCTION
    public.has_staff_role(text[]),
    public.is_active_staff(),
    public.owns_customer_record(bigint)
TO authenticated;

-- The backend's source-verified privileged workflow call list.
GRANT EXECUTE ON FUNCTION
    public.approve_return(bigint),
    public.complete_order_cancellation_refund(bigint, bigint, text, text),
    public.create_return_request(bigint, jsonb, text, text),
    public.create_supplier_return_claim(bigint, bigint, text, numeric),
    public.process_order_cancellation(bigint, bigint, boolean, text, text),
    public.process_return_disposition(bigint, text, bigint, bigint, numeric, text),
    public.process_return_item_disposition(bigint, text, boolean, bigint, bigint),
    public.process_return_refund(bigint, bigint, numeric, text, bigint, text, text),
    public.receive_return_item(bigint, bigint, text, text, bigint, text, text),
    public.record_offline_payment_collection(bigint, bigint, text),
    public.record_return_inspection(bigint, text, text, text, text, bigint, text[], boolean),
    public.record_supplier_return_claim_decision(bigint, boolean, text),
    public.reject_return(bigint, text),
    public.request_order_cancellation(bigint, text, bigint),
    public.resolve_supplier_return_claim(bigint, text),
    public.submit_supplier_return_claim(bigint),
    public.update_order_fulfillment(bigint, text, bigint, text, text)
TO service_role;

-- Trigger-only integrity routines remain attached to their triggers. Their
-- direct API execution is unnecessary. This timestamp helper is defined by
-- the core 20261215001 migration, not the optional OmniSpace package.
REVOKE EXECUTE ON FUNCTION
    public.prevent_fulfillment_history_changes(),
    public.validate_return_item(),
    public.prevent_receipt_history_mutation(),
    public.prevent_loyalty_transaction_changes(),
    public.omnispace_set_updated_at()
FROM PUBLIC, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
