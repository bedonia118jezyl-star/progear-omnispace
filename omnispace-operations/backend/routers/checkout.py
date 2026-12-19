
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
