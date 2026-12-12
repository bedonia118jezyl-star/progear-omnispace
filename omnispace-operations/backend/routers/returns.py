
from fastapi import APIRouter, Depends, status

from backend.permissions import require_permission
from backend.schemas.returns import (
    ReturnRequestCreate,
    ReturnReject,
    RefundProcess,
    ReturnDisposition,
    ReturnReceiptCreate,
    ReturnInspectionCreate,
    ReturnDispositionProcess,
    SupplierReturnClaimCreate,
    SupplierReturnClaimDecision,
    SupplierReturnClaimResolve
)
from backend.services import returns_service


router = APIRouter(
    prefix="/returns",
    tags=["Returns and Refunds"]
)


@router.post("/", status_code=status.HTTP_201_CREATED)
def create_return(
    payload: ReturnRequestCreate,
    current_user: dict = Depends(
        require_permission("returns.create_request")
    )
):
    return_id = returns_service.create_return_request(
        sale_id=payload.sale_id,
        items=[
            item.model_dump()
            for item in payload.items
        ],
        reason=payload.reason,
        notes=payload.notes
    )

    return {
        "message": "Return request created successfully.",
        "return_id": return_id
    }


@router.post("/{return_id}/approve")
def approve_return(
    return_id: int,
    current_user: dict = Depends(
        require_permission("returns.approve")
    )
):
    result = returns_service.approve_return(return_id)

    return {
        "message": "Return request approved successfully.",
        "result": result
    }


@router.post("/{return_id}/reject")
def reject_return(
    return_id: int,
    payload: ReturnReject,
    current_user: dict = Depends(
        require_permission("returns.reject")
    )
):
    result = returns_service.reject_return(
        return_id=return_id,
        reason=payload.reason
    )

    return {
        "message": "Return request rejected successfully.",
        "result": result
    }


@router.post("/{return_id}/refund", status_code=status.HTTP_201_CREATED)
def process_refund(
    return_id: int,
    payload: RefundProcess,
    current_user: dict = Depends(
        require_permission("returns.process_refund")
    )
):
    refund_id = returns_service.process_return_refund(
        return_id=return_id,
        payment_transaction_id=payload.payment_transaction_id,
        amount=payload.amount,
        refund_method=payload.refund_method,
        processed_by=current_user["staff_id"],
        reference_number=payload.reference_number,
        notes=payload.notes
    )

    return {
        "message": "Refund processed successfully.",
        "refund_id": refund_id
    }


@router.post(
    "/items/{return_item_id}/disposition",
    status_code=status.HTTP_200_OK
)
def process_return_disposition(
    return_item_id: int,
    payload: ReturnDisposition,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    result = returns_service.process_return_item_disposition(
        return_item_id=return_item_id,
        condition=payload.condition,
        restock=payload.restock,
        location_id=payload.location_id,
        processed_by=current_user["staff_id"]
    )

    return result




@router.post("/items/{return_item_id}/receive", status_code=status.HTTP_201_CREATED)
def receive_return(
    return_item_id: int,
    payload: ReturnReceiptCreate,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    receipt_item_id = returns_service.receive_return_item(
        return_item_id=return_item_id,
        location_id=payload.location_id,
        receipt_number=payload.receipt_number,
        return_channel=payload.return_channel,
        received_by=current_user["staff_id"],
        tracking_number=payload.tracking_number,
        notes=payload.notes
    )

    return {
        "message": "Returned item received. Pending physical inspection.",
        "receipt_item_id": receipt_item_id
    }


@router.post("/receipts/items/{receipt_item_id}/inspect", status_code=status.HTTP_201_CREATED)
def inspect_return(
    receipt_item_id: int,
    payload: ReturnInspectionCreate,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    inspection_id = returns_service.record_return_inspection(
        receipt_item_id=receipt_item_id,
        grade=payload.grade,
        responsibility=payload.responsibility,
        return_eligibility=payload.return_eligibility,
        findings=payload.findings,
        inspected_by=current_user["staff_id"],
        evidence_urls=payload.evidence_urls,
        violates_return_conditions=payload.violates_return_conditions
    )

    return {
        "message": "Return inspection recorded successfully.",
        "inspection_id": inspection_id
    }


@router.post("/inspections/{inspection_id}/disposition", status_code=status.HTTP_201_CREATED)
def disposition_return(
    inspection_id: int,
    payload: ReturnDispositionProcess,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    disposition_id = returns_service.process_return_disposition(
        inspection_id=inspection_id,
        disposition_type=payload.disposition_type,
        location_id=payload.location_id,
        processed_by=current_user["staff_id"],
        markdown_percentage=payload.markdown_percentage,
        reason=payload.reason
    )

    return {
        "message": "Return inventory disposition processed successfully.",
        "disposition_id": disposition_id
    }




@router.post("/supplier-claims/", status_code=status.HTTP_201_CREATED)
def create_supplier_claim(
    payload: SupplierReturnClaimCreate,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    claim_id = returns_service.create_supplier_return_claim(payload)

    return {
        "message": "Supplier return claim created successfully.",
        "claim_id": claim_id
    }


@router.post("/supplier-claims/{claim_id}/submit")
def submit_supplier_claim(
    claim_id: int,
    current_user: dict = Depends(
        require_permission("returns.restock")
    )
):
    result = returns_service.submit_supplier_return_claim(claim_id)

    return {
        "message": "Supplier return claim submitted successfully.",
        "result": result
    }


@router.post("/supplier-claims/{claim_id}/decision")
def decide_supplier_claim(
    claim_id: int,
    payload: SupplierReturnClaimDecision,
    current_user: dict = Depends(
        require_permission("returns.approve")
    )
):
    result = returns_service.record_supplier_return_claim_decision(
        claim_id,
        payload
    )

    return {
        "message": "Supplier return claim decision recorded successfully.",
        "result": result
    }


@router.post("/supplier-claims/{claim_id}/resolve")
def resolve_supplier_claim(
    claim_id: int,
    payload: SupplierReturnClaimResolve,
    current_user: dict = Depends(
        require_permission("returns.approve")
    )
):
    result = returns_service.resolve_supplier_return_claim(
        claim_id,
        payload
    )

    return {
        "message": "Supplier return claim resolved successfully.",
        "result": result
    }
