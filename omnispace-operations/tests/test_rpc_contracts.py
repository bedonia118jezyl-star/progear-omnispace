"""Static contract tests for ProGear backend -> Supabase RPC payloads.

These tests inspect service source without connecting to Supabase. They verify
that each expected RPC is called with the named argument keys in the verified
database signatures or separately reviewed optional migration proposals.
"""
from __future__ import annotations

import ast
from pathlib import Path

import pytest


SERVICES_DIR = Path(__file__).resolve().parents[1] / "backend" / "services"

# Argument names are taken from the live pg_get_function_arguments inventory.
EXPECTED_RPC_ARGS = {
    "adjust_inventory_stock": {"p_variant_id", "p_location_id", "p_quantity_change", "p_staff_id", "p_movement_type", "p_notes"},
    "approve_return": {"p_return_id"},
    "bulk_create_products": {"p_products"},
    "cancel_purchase": {"p_purchase_id", "p_staff_id"},
    "complete_order_cancellation_refund": {"p_refund_id", "p_processed_by", "p_reference_number", "p_notes"},
    "confirm_online_payment": {"p_payment_transaction_id", "p_reference_number"},
    "create_online_order": {"p_customer_id", "p_items", "p_fulfillment_method", "p_payment_method", "p_shipping_address", "p_discount_code_id"},
    "create_pos_sale": {"p_staff_id", "p_location_id", "p_items", "p_payment_method", "p_amount_tendered", "p_customer_id", "p_reference_number", "p_notes"},
    "create_product": {"p_department_id", "p_brand_id", "p_name", "p_slug", "p_description", "p_image_url", "p_audiences", "p_activity_ids", "p_variants"},
    "create_purchase": {"p_supplier_id", "p_purchase_date", "p_notes", "p_items", "p_staff_id"},
    "create_return_request": {"p_sale_id", "p_items", "p_reason", "p_notes"},
    "create_supplier_return_claim": {"p_disposition_id", "p_supplier_id", "p_claim_type", "p_claim_amount"},
    "expire_online_payment": {"p_payment_transaction_id"},
    "fail_online_payment": {"p_payment_transaction_id"},
    "process_expired_online_payments": {"p_limit"},
    "process_order_cancellation": {"p_cancellation_id", "p_processed_by", "p_approve", "p_refund_method", "p_notes"},
    "process_return_disposition": {"p_inspection_id", "p_disposition_type", "p_location_id", "p_processed_by", "p_markdown_percentage", "p_reason"},
    "process_return_item_disposition": {"p_return_item_id", "p_condition", "p_restock", "p_location_id", "p_processed_by"},
    "process_return_refund": {"p_return_id", "p_payment_transaction_id", "p_amount", "p_refund_method", "p_processed_by", "p_reference_number", "p_notes"},
    "receive_purchase": {"p_purchase_id", "p_location_id", "p_staff_id", "p_receipt_number", "p_items", "p_notes"},
    "receive_return_item": {"p_return_item_id", "p_location_id", "p_receipt_number", "p_return_channel", "p_received_by", "p_tracking_number", "p_notes"},
    "record_offline_payment_collection": {"p_payment_transaction_id", "p_recorded_by", "p_reference_number"},
    "record_return_inspection": {"p_receipt_item_id", "p_grade", "p_responsibility", "p_return_eligibility", "p_findings", "p_inspected_by", "p_evidence_urls", "p_violates_return_conditions"},
    "record_supplier_return_claim_decision": {"p_claim_id", "p_approved", "p_resolution_notes"},
    "reject_return": {"p_return_id", "p_reason"},
    "request_order_cancellation": {"p_sale_id", "p_reason", "p_customer_id"},
    "resolve_supplier_return_claim": {"p_claim_id", "p_resolution_notes"},
    "submit_purchase": {"p_purchase_id", "p_staff_id"},
    "submit_supplier_return_claim": {"p_claim_id"},
    "transfer_inventory_stock": {"p_variant_id", "p_source_location_id", "p_destination_location_id", "p_quantity", "p_staff_id", "p_notes"},
    "update_order_fulfillment": {"p_fulfillment_id", "p_action", "p_performed_by", "p_tracking_number", "p_notes"},
    "update_product": {"p_product_id", "p_product_fields", "p_audiences", "p_activity_ids", "p_variants"},
    "update_purchase": {"p_purchase_id", "p_supplier_id", "p_purchase_date", "p_notes", "p_items", "p_staff_id"},
    "set_product_active": {"p_product_id", "p_is_active", "p_actor_staff_id"},
}


def _literal_dict_keys(node: ast.AST) -> set[str] | None:
    if not isinstance(node, ast.Dict):
        return None
    keys: set[str] = set()
    for key in node.keys:
        if not isinstance(key, ast.Constant) or not isinstance(key.value, str):
            return None
        keys.add(key.value)
    return keys


def _calls_in_function(function: ast.FunctionDef | ast.AsyncFunctionDef):
    """Yield (RPC name, argument-key set) resolved from each service function."""
    assignments: dict[str, ast.AST] = {}
    for node in ast.walk(function):
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            value = node.value
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            for target in targets:
                if isinstance(target, ast.Name) and value is not None:
                    assignments[target.id] = value

    for node in ast.walk(function):
        if not isinstance(node, ast.Call):
            continue

        rpc_name = None
        params_node = None

        # admin_supabase.rpc("rpc_name", params)
        if (
            isinstance(node.func, ast.Attribute)
            and node.func.attr == "rpc"
            and isinstance(node.func.value, ast.Name)
            and node.func.value.id == "admin_supabase"
            and len(node.args) >= 2
        ):
            name_node, params_node = node.args[0], node.args[1]
            if isinstance(name_node, ast.Constant) and isinstance(name_node.value, str):
                rpc_name = name_node.value
            elif isinstance(name_node, ast.Subscript) and isinstance(name_node.value, ast.Name):
                mapping = assignments.get(name_node.value.id)
                if isinstance(mapping, ast.Dict):
                    # Dynamic action maps (e.g. submit/cancel purchase) expose
                    # each possible RPC name through the same payload shape.
                    for value in mapping.values:
                        if isinstance(value, ast.Constant) and isinstance(value.value, str):
                            rpc_name = value.value
                            keys = _literal_dict_keys(params_node)
                            if keys is None and isinstance(params_node, ast.Name):
                                keys = _literal_dict_keys(assignments.get(params_node.id, ast.Pass()))
                            if keys is not None:
                                yield rpc_name, keys
                    continue

        # _execute_rpc("rpc_name", params) in cancellation/returns services
        elif isinstance(node.func, ast.Name) and node.func.id == "_execute_rpc" and len(node.args) >= 2:
            name_node, params_node = node.args[0], node.args[1]
            if isinstance(name_node, ast.Constant) and isinstance(name_node.value, str):
                rpc_name = name_node.value

        if not rpc_name or params_node is None:
            continue

        keys = _literal_dict_keys(params_node)
        if keys is None and isinstance(params_node, ast.Name):
            keys = _literal_dict_keys(assignments.get(params_node.id, ast.Pass()))

        if keys is not None:
            yield rpc_name, keys


def _collect_rpc_contracts() -> dict[str, list[set[str]]]:
    found: dict[str, list[set[str]]] = {}
    for path in SERVICES_DIR.glob("*.py"):
        if path.name.startswith("__"):
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                for rpc_name, keys in _calls_in_function(node):
                    found.setdefault(rpc_name, []).append(keys)
    return found


RPC_CONTRACTS = _collect_rpc_contracts()


@pytest.mark.parametrize("rpc_name", sorted(EXPECTED_RPC_ARGS))
def test_backend_rpc_argument_keys_match_live_database(rpc_name: str):
    assert rpc_name in RPC_CONTRACTS, f"Backend service does not call expected RPC: {rpc_name}"
    actual_options = RPC_CONTRACTS[rpc_name]
    expected = EXPECTED_RPC_ARGS[rpc_name]
    assert expected in actual_options, (
        f"{rpc_name} argument mismatch. Expected {sorted(expected)}; "
        f"found {[sorted(option) for option in actual_options]}"
    )


def test_backend_has_no_unexpected_rpc_calls():
    unexpected = sorted(set(RPC_CONTRACTS) - set(EXPECTED_RPC_ARGS))
    assert not unexpected, f"Unexpected RPC calls need audit: {unexpected}"


def test_all_33_expected_rpc_contracts_are_discovered():
    missing = sorted(set(EXPECTED_RPC_ARGS) - set(RPC_CONTRACTS))
    assert not missing, f"Expected RPCs not discovered in backend services: {missing}"
