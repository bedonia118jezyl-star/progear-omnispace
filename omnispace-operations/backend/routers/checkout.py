
from fastapi import APIRouter, Depends, HTTPException, status

from backend.auth import get_current_user
from backend.user_service import identify_customer
from backend.schemas.checkout import CheckoutRequest
from backend.services.checkout_service import create_online_order


router = APIRouter(
    prefix="/checkout",
    tags=["Checkout"]
)


@router.post("/")
def checkout(
    order: CheckoutRequest,
    auth_user=Depends(get_current_user)
):
    current_user = identify_customer(auth_user)

    if current_user["account_type"] != "customer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only customer accounts can place online orders."
        )

    return create_online_order(
        customer_id=current_user["customer_id"],
        items=[
            item.model_dump()
            for item in order.items
        ],
        fulfillment_method=order.fulfillment_method,
        payment_method=order.payment_method,
        shipping_address=order.shipping_address,
        discount_code_id=order.discount_code_id
    )

from uuid import UUID
from backend.schemas.checkout import CheckoutQuoteRequest, CheckoutConfirmRequest
from backend.services.checkout_service import quote_checkout, confirm_checkout, recover_checkout


def _customer(auth_user):
    account = identify_customer(auth_user)
    if account["account_type"] != "customer":
        raise HTTPException(status_code=403, detail="Only customers can access checkout.")
    return account["customer_id"]


@router.post("/quote")
def review_checkout(order: CheckoutQuoteRequest, auth_user=Depends(get_current_user)):
    return quote_checkout(_customer(auth_user), order)


@router.post("/confirm")
def confirm_reviewed_checkout(order: CheckoutConfirmRequest, auth_user=Depends(get_current_user)):
    return confirm_checkout(_customer(auth_user), order)


@router.get("/attempts/{attempt_id}")
def recover_reviewed_checkout(attempt_id: UUID, auth_user=Depends(get_current_user)):
    return recover_checkout(_customer(auth_user), str(attempt_id))
