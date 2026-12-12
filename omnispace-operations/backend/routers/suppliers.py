from fastapi import APIRouter, Depends, Query

from backend.permissions import require_permission
from backend.schemas.supplier import (
    SupplierCreate,
    SupplierUpdate,
    SupplierStatusUpdate
)
from backend.services.supplier_service import (
    get_suppliers,
    create_supplier,
    update_supplier,
    update_supplier_status
)


router = APIRouter(prefix="/suppliers", tags=["Suppliers"])


@router.get("/")
def list_suppliers(
    active_only: bool = Query(default=False),
    current_user=Depends(require_permission("suppliers.view"))
):
    return get_suppliers(active_only)


@router.post("/")
def add_supplier(
    supplier: SupplierCreate,
    current_user=Depends(require_permission("suppliers.create"))
):
    return create_supplier(supplier)


@router.put("/{supplier_id}")
def edit_supplier(
    supplier_id: int,
    supplier: SupplierUpdate,
    current_user=Depends(require_permission("suppliers.update"))
):
    return update_supplier(supplier_id, supplier)


@router.patch("/{supplier_id}/status")
def change_supplier_status(
    supplier_id: int,
    status_data: SupplierStatusUpdate,
    current_user=Depends(require_permission("suppliers.archive"))
):
    return update_supplier_status(supplier_id, status_data)