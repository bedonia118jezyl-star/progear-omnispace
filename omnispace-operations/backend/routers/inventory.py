from fastapi import APIRouter, Depends, Query

from backend.permissions import require_permission
from backend.schemas.inventory import StockAdjustment, StockTransfer
from backend.services.inventory_service import (
    get_inventory_stock,
    adjust_stock,
    transfer_stock,
    get_inventory_movements
)


router = APIRouter(prefix="/inventory", tags=["Inventory"])


@router.get("/locations")
def list_inventory_locations(
    current_user=Depends(require_permission("inventory.view"))
):
    from backend.supabase_client import admin_supabase
    from backend.staff_scope import inventory_location_scope

    location_scope = inventory_location_scope(current_user)

    query = (
        admin_supabase.table("inventory_locations")
        .select("id, name, code, location_type, address, is_active")
        .eq("is_active", True)
        .order("name")
    )
    if location_scope is not None:
        query = query.eq("id", location_scope)

    response = query.execute()

    return response.data


@router.get("/stock")
def list_inventory(
    location_id: int | None = Query(default=None, gt=0),
    variant_id: int | None = Query(default=None, gt=0),
    current_user=Depends(require_permission("inventory.view"))
):
    return get_inventory_stock(location_id, variant_id, current_user)


@router.post("/adjust")
def create_stock_adjustment(
    adjustment: StockAdjustment,
    current_user=Depends(require_permission("inventory.adjust"))
):
    return adjust_stock(adjustment, current_user)


@router.post("/transfer")
def create_stock_transfer(
    transfer: StockTransfer,
    current_user=Depends(require_permission("inventory.transfer"))
):
    return transfer_stock(transfer, current_user)


@router.get("/movements")
def list_inventory_movements(
    location_id: int | None = Query(default=None, gt=0),
    variant_id: int | None = Query(default=None, gt=0),
    movement_type: str | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    current_user=Depends(
        require_permission("inventory.movements.view")
    )
):
    return get_inventory_movements(
        location_id,
        variant_id,
        movement_type,
        limit,
        current_user,
    )
