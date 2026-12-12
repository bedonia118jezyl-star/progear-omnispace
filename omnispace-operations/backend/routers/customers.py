
from fastapi import APIRouter, Depends, Query

from backend.permissions import require_permission
from backend.schemas.customer import CustomerCreate, CustomerUpdate
from backend.services.customer_service import (
    get_customers,
    get_customer,
    create_customer,
    update_customer,
    get_customer_history,
)

router = APIRouter(
    prefix="/customers",
    tags=["Customers"]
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
