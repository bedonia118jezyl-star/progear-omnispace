
import logging
from decimal import Decimal
from typing import Any

from fastapi import HTTPException

from backend.schemas.returns import (
    SupplierReturnClaimCreate,
    SupplierReturnClaimDecision,
    SupplierReturnClaimResolve,
)

from backend.supabase_client import admin_supabase



logger = logging.getLogger(__name__)


def _execute_rpc(
    function_name: str,
    params: dict[str, Any]
) -> Any:
    try:
        response = admin_supabase.rpc(
            function_name,
            params
        ).execute()

        return response.data

    except Exception as exc:
        logger.exception(
            "Database RPC failed: %s",
            function_name
        )

        message = getattr(exc, "message", None)

        if message:
            raise HTTPException(
                status_code=400,
                detail=message
            ) from exc

        raise HTTPException(
            status_code=500,
            detail="Unable to process the return operation."
        ) from exc


def create_return_request(
    sale_id: int,
    items: list[dict],
    reason: str | None = None,
    notes: str | None = None
) -> int:
    return _execute_rpc(
        "create_return_request",
        {
            "p_sale_id": sale_id,
            "p_items": items,
            "p_reason": reason,
            "p_notes": notes
        }
    )


def approve_return(
    return_id: int
) -> Any:
    return _execute_rpc(
        "approve_return",
        {
            "p_return_id": return_id
        }
    )


def reject_return(
    return_id: int,
    reason: str
) -> Any:
    return _execute_rpc(
        "reject_return",
        {
            "p_return_id": return_id,
            "p_reason": reason
        }
    )


def process_return_refund(
    return_id: int,
    payment_transaction_id: int,
    amount: Decimal,
    refund_method: str,
    processed_by: int,
    reference_number: str | None = None,
    notes: str | None = None
) -> int:
    return _execute_rpc(
        "process_return_refund",
        {
            "p_return_id": return_id,
            "p_payment_transaction_id": payment_transaction_id,
            "p_amount": float(amount),
            "p_refund_method": refund_method,
            "p_processed_by": processed_by,
            "p_reference_number": reference_number,
            "p_notes": notes
        }
    )


def process_return_item_disposition(
    return_item_id: int,
    condition: str,
    restock: bool,
    location_id: int | None,
    processed_by: int
) -> dict:
    return _execute_rpc(
        "process_return_item_disposition",
        {
            "p_return_item_id": return_item_id,
            "p_condition": condition,
            "p_restock": restock,
            "p_location_id": location_id,
            "p_processed_by": processed_by
        }
    )




def receive_return_item(
    return_item_id: int,
    location_id: int,
    receipt_number: str,
    return_channel: str,
    received_by: int,
    tracking_number: str | None = None,
    notes: str | None = None
) -> int:
    return _execute_rpc(
        "receive_return_item",
        {
            "p_return_item_id": return_item_id,
            "p_location_id": location_id,
            "p_receipt_number": receipt_number,
            "p_return_channel": return_channel,
            "p_received_by": received_by,
            "p_tracking_number": tracking_number,
            "p_notes": notes
        }
    )


def record_return_inspection(
    receipt_item_id: int,
    grade: str,
    responsibility: str,
    return_eligibility: str,
    findings: str,
    inspected_by: int,
    evidence_urls: list[str] | None = None,
    violates_return_conditions: bool = False
) -> int:
    return _execute_rpc(
        "record_return_inspection",
        {
            "p_receipt_item_id": receipt_item_id,
            "p_grade": grade,
            "p_responsibility": responsibility,
            "p_return_eligibility": return_eligibility,
            "p_findings": findings,
            "p_inspected_by": inspected_by,
            "p_evidence_urls": evidence_urls or [],
            "p_violates_return_conditions": violates_return_conditions
        }
    )


def process_return_disposition(
    inspection_id: int,
    disposition_type: str,
    location_id: int | None,
    processed_by: int,
    markdown_percentage: Decimal | None = None,
    reason: str | None = None
) -> int:
    return _execute_rpc(
        "process_return_disposition",
        {
            "p_inspection_id": inspection_id,
            "p_disposition_type": disposition_type,
            "p_location_id": location_id,
            "p_processed_by": processed_by,
            "p_markdown_percentage": (
                float(markdown_percentage)
                if markdown_percentage is not None
                else None
            ),
            "p_reason": reason
        }
    )




def create_supplier_return_claim(payload: SupplierReturnClaimCreate):
    return _execute_rpc(
        "create_supplier_return_claim",
        {
            "p_disposition_id": payload.disposition_id,
            "p_supplier_id": payload.supplier_id,
            "p_claim_type": payload.claim_type,
            "p_claim_amount": (
                float(payload.claim_amount)
                if payload.claim_amount is not None
                else None
            ),
        },
    )


def submit_supplier_return_claim(claim_id: int):
    return _execute_rpc(
        "submit_supplier_return_claim",
        {"p_claim_id": claim_id},
    )


def record_supplier_return_claim_decision(
    claim_id: int,
    payload: SupplierReturnClaimDecision,
):
    return _execute_rpc(
        "record_supplier_return_claim_decision",
        {
            "p_claim_id": claim_id,
            "p_approved": payload.approved,
            "p_resolution_notes": payload.resolution_notes,
        },
    )


def resolve_supplier_return_claim(
    claim_id: int,
    payload: SupplierReturnClaimResolve,
):
    return _execute_rpc(
        "resolve_supplier_return_claim",
        {
            "p_claim_id": claim_id,
            "p_resolution_notes": payload.resolution_notes,
        },
    )
