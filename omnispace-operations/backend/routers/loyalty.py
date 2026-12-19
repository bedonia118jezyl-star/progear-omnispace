from fastapi import APIRouter, Depends, HTTPException

from backend.permissions import require_permission
from backend.schemas.loyalty import LoyaltyAdjustmentCreate
from backend.auth import get_current_user
from backend.user_service import identify_customer
from backend.services.loyalty_service import (
    get_loyalty_account,
    get_loyalty_transactions,
    get_staff_customer_loyalty,
    adjust_loyalty_points,
)

router = APIRouter(prefix="/loyalty", tags=["Customer Loyalty"])


def get_customer_id(auth_user):
    current_user = identify_customer(auth_user)

    if current_user["account_type"] != "customer":
        raise HTTPException(
            status_code=403,
            detail="Only customer accounts can access loyalty rewards.",
        )

    return current_user["customer_id"]


@router.get("/account")
def retrieve_loyalty_account(
    auth_user=Depends(get_current_user),
):
    customer_id = get_customer_id(auth_user)
    return get_loyalty_account(customer_id)


@router.get("/transactions")
def retrieve_loyalty_transactions(
    auth_user=Depends(get_current_user),
):
    customer_id = get_customer_id(auth_user)
    return get_loyalty_transactions(customer_id)


@router.get("/staff/customers/{customer_id}")
def staff_get_customer_loyalty(
    customer_id: int,
    staff=Depends(require_permission("loyalty.view")),
):
    try:
        return get_staff_customer_loyalty(customer_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/staff/adjustments", status_code=201)
def staff_adjust_loyalty(
    adjustment: LoyaltyAdjustmentCreate,
    staff=Depends(require_permission("loyalty.adjust")),
):
    try:
        return adjust_loyalty_points(
            customer_id=adjustment.customer_id,
            points_change=adjustment.points_change,
            description=adjustment.description,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
