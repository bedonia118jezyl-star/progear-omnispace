
from fastapi import APIRouter, Depends, HTTPException, Query, status

from backend.permissions import require_permission
from backend.auth import get_current_user
from backend.user_service import identify_customer
from backend.schemas.customer import (
    CustomerCreate,
    CustomerProfileUpdate,
    CustomerUpdate,
)
from backend.services.customer_service import (
    get_customers,
    get_customer,
    create_customer,
    update_customer,
    get_customer_history,
    get_customer_profile,
    update_customer_profile,
)

router = APIRouter(
    prefix="/customers",
    tags=["Customers"]
)


@router.get("/me")
def my_customer_profile(auth_user=Depends(get_current_user)):
    account = identify_customer(auth_user)
    if account["account_type"] != "customer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only customer accounts can access this profile.",
        )
    return get_customer_profile(account["customer_id"])


@router.patch("/me")
def edit_my_customer_profile(
    profile: CustomerProfileUpdate,
    auth_user=Depends(get_current_user),
):
    account = identify_customer(auth_user)
    if account["account_type"] != "customer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only customer accounts can access this profile.",
        )
    return update_customer_profile(
        account["customer_id"],
        profile.model_dump(exclude_unset=True),
    )


@router.get("/")
def list_customers(
    search: str | None = Query(default=None),
    current_user=Depends(require_permission("customers.view")),
):
    return get_customers(search)


@router.get("/{customer_id}")
def customer_details(
    customer_id: int,
    current_user=Depends(require_permission("customers.view")),
):
    return get_customer(customer_id)


@router.get("/{customer_id}/history")
def customer_history(
    customer_id: int,
    current_user=Depends(require_permission("customers.history.view")),
):
    return get_customer_history(customer_id)


@router.post("/")
def add_customer(
    customer: CustomerCreate,
    current_user=Depends(require_permission("customers.create")),
):
    return create_customer(
        customer.model_dump(exclude_unset=True)
    )


@router.patch("/{customer_id}")
def edit_customer(
    customer_id: int,
    customer: CustomerUpdate,
    current_user=Depends(require_permission("customers.update")),
):
    return update_customer(
        customer_id,
        customer.model_dump(exclude_unset=True)
    )
