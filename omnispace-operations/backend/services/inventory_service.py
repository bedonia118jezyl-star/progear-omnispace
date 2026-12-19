import logging

from fastapi import HTTPException
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase
from backend.schemas.inventory import StockAdjustment, StockTransfer
from backend.staff_scope import inventory_location_scope, require_inventory_location


logger = logging.getLogger(__name__)


def get_inventory_stock(location_id=None, variant_id=None, current_user=None):
    try:
        location_id = inventory_location_scope(current_user or {}, location_id)
        # Read past the REST row limit in stable location/variant order.
        rows = []
        page_size = 500
        while True:
            query = (
                admin_supabase.table("inventory_stock")
                .select(
                    "*, "
                    "inventory_locations(*), "
                    "product_variants(*, products(id, name, slug))"
                )
            )

            if location_id is not None:
                query = query.eq("location_id", location_id)

            if variant_id is not None:
                query = query.eq("variant_id", variant_id)
            page = (
                query.order("location_id").order("variant_id")
                .range(len(rows), len(rows) + page_size - 1)
                .execute().data or []
            )
            rows.extend(page)
            if len(page) < page_size:
                return rows

    except HTTPException:
        raise
    except Exception:
        logger.exception("Inventory retrieval failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve inventory."
        )


def adjust_stock(adjustment: StockAdjustment, current_user: dict):
    try:
        require_inventory_location(current_user, adjustment.location_id)
        response = admin_supabase.rpc(
            "adjust_inventory_stock",
            {
                "p_variant_id": adjustment.variant_id,
                "p_location_id": adjustment.location_id,
                "p_quantity_change": adjustment.quantity_change,
                "p_staff_id": current_user["staff_id"],
                "p_movement_type": adjustment.movement_type,
                "p_notes": adjustment.notes,
            }
        ).execute()

        return response.data

    except HTTPException:
        raise
    except APIError:
        logger.exception("Inventory adjustment failed")
        raise HTTPException(
            status_code=400,
            detail="Inventory adjustment failed. Check stock and supplied values."
        )

    except Exception:
        logger.exception("Inventory adjustment failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to adjust inventory."
        )


def transfer_stock(transfer: StockTransfer, current_user: dict):
    try:
        # Inventory Staff may transfer stock out of their assigned location;
        # Admin and Manager retain organization-wide transfer authority.
        require_inventory_location(current_user, transfer.source_location_id)
        response = admin_supabase.rpc(
            "transfer_inventory_stock",
            {
                "p_variant_id": transfer.variant_id,
                "p_source_location_id": transfer.source_location_id,
                "p_destination_location_id": transfer.destination_location_id,
                "p_quantity": transfer.quantity,
                "p_staff_id": current_user["staff_id"],
                "p_notes": transfer.notes,
            }
        ).execute()

        return response.data

    except HTTPException:
        raise
    except APIError:
        logger.exception("Inventory transfer failed")
        raise HTTPException(
            status_code=400,
            detail="Inventory transfer failed. Check stock and location values."
        )

    except HTTPException:
        raise
    except Exception:
        logger.exception("Inventory transfer failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to transfer inventory."
        )


def get_inventory_movements(
    location_id=None,
    variant_id=None,
    movement_type=None,
    limit=100,
    current_user=None,
):
    try:
        location_id = inventory_location_scope(current_user or {}, location_id)
        query = (
            admin_supabase.table("inventory_movements")
            .select(
                "*, "
                "inventory_locations(*), "
                "product_variants(*, products(id, name, slug))"
            )
        )

        if location_id is not None:
            query = query.eq("location_id", location_id)

        if variant_id is not None:
            query = query.eq("variant_id", variant_id)

        if movement_type is not None:
            query = query.eq("movement_type", movement_type)

        response = (
            query.order("created_at", desc=True)
            .limit(limit)
            .execute()
        )

        return response.data

    except HTTPException:
        raise
    except Exception:
        logger.exception("Inventory movement retrieval failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve inventory movements."
        )
