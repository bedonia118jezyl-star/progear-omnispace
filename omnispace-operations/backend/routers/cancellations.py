from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from backend.auth import get_current_user
from backend.user_service import identify_customer
from backend.permissions import require_permission

from backend.services.cancellation_service import (
    request_order_cancellation,
    process_order_cancellation,
    complete_order_cancellation_refund,
    get_cancellations,
)


router = APIRouter(
    prefix="/cancellations",
    tags=["Order Cancellations"],
)


RefundMethod = Literal[
    "Cash",
    "Card",
    "E-wallet",
    "Bank Transfer",
    "QR Payment",
    "Over-the-Counter",
    "Other",
]


class CancellationRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class CancellationDecisionRequest(BaseModel):
    approve: bool
    refund_method: RefundMethod | None = None
    notes: str | None = Field(default=None, max_length=1000)


class CancellationRefundCompletionRequest(BaseModel):
    reference_number: str | None = Field(default=None, max_length=255)
    notes: str | None = Field(default=None, max_length=1000)


@router.post("/orders/{sale_id}/request")
def submit_cancellation_request(
    sale_id: int,
    request: CancellationRequest,
    auth_user=Depends(get_current_user),
):
    current_user = identify_customer(auth_user)

    if current_user["account_type"] != "customer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only customers can submit cancellation requests.",
        )

    cancellation_id = request_order_cancellation(
        sale_id=sale_id,
        customer_id=current_user["customer_id"],
        reason=request.reason.strip(),
    )

    return {
        "message": "Cancellation request submitted successfully.",
        "cancellation_id": cancellation_id,
    }


@router.get("/")
def list_cancellation_requests(
    status_filter: Literal[
        "Pending",
        "Approved",
        "Rejected",
        "Completed",
    ] | None = None,
    staff=Depends(
        require_permission("orders.cancellations.view")
    ),
):
    cancellations = get_cancellations(status_filter)

    return {
        "message": "Cancellation records retrieved successfully.",
        "count": len(cancellations),
        "cancellations": cancellations,
    }


@router.post("/{cancellation_id}/process")
def decide_cancellation_request(
    cancellation_id: int,
    request: CancellationDecisionRequest,
    staff=Depends(
        require_permission("orders.cancellations.process")
    ),
):
    result = process_order_cancellation(
        cancellation_id=cancellation_id,
        staff_id=staff["staff_id"],
        approve=request.approve,
        refund_method=request.refund_method,
        notes=request.notes,
    )

    return {
        "message": "Cancellation request processed successfully.",
        "result": result,
    }


@router.post("/refunds/{refund_id}/complete")
def complete_cancellation_refund(
    refund_id: int,
    request: CancellationRefundCompletionRequest,
    staff=Depends(
        require_permission("orders.cancellations.refund")
    ),
):
    result = complete_order_cancellation_refund(
        refund_id=refund_id,
        staff_id=staff["staff_id"],
        reference_number=request.reference_number,
        notes=request.notes,
    )

    return {
        "message": "Cancellation refund completion recorded successfully.",
        "completed": result,
    }
