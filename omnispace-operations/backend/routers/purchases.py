from fastapi import APIRouter, Depends, Query

from backend.permissions import require_permission
from backend.schemas.purchase import (
    PurchaseCreate,
    PurchaseUpdate,
    PurchaseReceive
)
from backend.services.purchase_service import (
    get_purchases,
    get_purchase,
    create_purchase,
    update_purchase,
    change_purchase_status,
    receive_purchase
)

router = APIRouter(prefix="/purchases", tags=["Purchases"])


@router.get("/")
def list_purchases(
    purchase_status: str | None = Query(default=None, alias="status"),
    supplier_id: int | None = Query(default=None, gt=0),
    current_user=Depends(require_permission("purchases.view"))
):
    return get_purchases(purchase_status, supplier_id)


@router.get("/{purchase_id}")
def retrieve_purchase(
    purchase_id: int,
    current_user=Depends(require_permission("purchases.view"))
):
    return get_purchase(purchase_id)


@router.post("/")
def add_purchase(
    purchase: PurchaseCreate,
    current_user=Depends(require_permission("purchases.create"))
):
    return create_purchase(purchase, current_user["staff_id"])


@router.put("/{purchase_id}")
def edit_purchase(
    purchase_id: int,
    purchase: PurchaseUpdate,
    current_user=Depends(require_permission("purchases.edit_draft"))
):
    return update_purchase(purchase_id, purchase, current_user["staff_id"])


@router.post("/{purchase_id}/submit")
def submit_purchase_order(
    purchase_id: int,
    current_user=Depends(require_permission("purchases.create"))
):
    return change_purchase_status(purchase_id, "submit", current_user["staff_id"])


@router.post("/{purchase_id}/cancel")
def cancel_purchase_order(
    purchase_id: int,
    current_user=Depends(require_permission("purchases.cancel"))
):
    return change_purchase_status(purchase_id, "cancel", current_user["staff_id"])


@router.post("/{purchase_id}/receive")
def receive_purchase_order(
    purchase_id: int,
    receipt: PurchaseReceive,
    current_user=Depends(require_permission("purchases.receive"))
):
    return receive_purchase(
        purchase_id,
        receipt,
        current_user["staff_id"]
    )
