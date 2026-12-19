
from fastapi import APIRouter, Depends, HTTPException, status

from backend.auth import get_current_user
from backend.user_service import identify_customer
from backend.services.wishlist_service import (
    get_wishlist,
    add_to_wishlist,
    remove_from_wishlist
)

router = APIRouter(
    prefix="/wishlist",
    tags=["Customer Wishlist"]
)


def get_customer_id(auth_user):
    current_user = identify_customer(auth_user)

    if current_user["account_type"] != "customer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only customer accounts can manage wishlists."
        )

    return current_user["customer_id"]


@router.get("/")
def retrieve_wishlist(
    auth_user=Depends(get_current_user)
):
    customer_id = get_customer_id(auth_user)
    return get_wishlist(customer_id)


@router.post("/{product_id}")
def save_product_to_wishlist(
    product_id: int,
    auth_user=Depends(get_current_user)
):
    if product_id <= 0:
        raise HTTPException(
            status_code=400,
            detail="Invalid product ID."
        )

    customer_id = get_customer_id(auth_user)

    return add_to_wishlist(customer_id, product_id)


@router.delete("/{product_id}")
def delete_wishlist_item(
    product_id: int,
    auth_user=Depends(get_current_user)
):
    if product_id <= 0:
        raise HTTPException(
            status_code=400,
            detail="Invalid product ID."
        )

    customer_id = get_customer_id(auth_user)

    return remove_from_wishlist(customer_id, product_id)
