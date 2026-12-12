import logging

from fastapi import HTTPException
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase
from backend.schemas.supplier import (
    SupplierCreate,
    SupplierUpdate,
    SupplierStatusUpdate
)

logger = logging.getLogger(__name__)


def get_suppliers(active_only=False):
    try:
        query = admin_supabase.table("suppliers").select("*")

        if active_only:
            query = query.eq("is_active", True)

        return query.order("name").execute().data

    except Exception:
        logger.exception("Supplier retrieval failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve suppliers."
        )


def create_supplier(supplier: SupplierCreate):
    try:
        response = (
            admin_supabase.table("suppliers")
            .insert(supplier.model_dump())
            .execute()
        )

        return response.data[0]

    except APIError:
        logger.exception("Supplier creation failed")
        raise HTTPException(
            status_code=400,
            detail="Unable to create supplier. Check the supplied information."
        )

    except Exception:
        logger.exception("Supplier creation failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to create supplier."
        )


def update_supplier(supplier_id: int, supplier: SupplierUpdate):
    try:
        changes = supplier.model_dump(exclude_unset=True)

        if not changes:
            raise HTTPException(
                status_code=400,
                detail="No supplier information provided."
            )

        response = (
            admin_supabase.table("suppliers")
            .update(changes)
            .eq("id", supplier_id)
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=404,
                detail="Supplier not found."
            )

        return response.data[0]

    except HTTPException:
        raise
    except Exception:
        logger.exception("Supplier update failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to update supplier."
        )


def update_supplier_status(
    supplier_id: int,
    status_data: SupplierStatusUpdate
):
    try:
        response = (
            admin_supabase.table("suppliers")
            .update({"is_active": status_data.is_active})
            .eq("id", supplier_id)
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=404,
                detail="Supplier not found."
            )

        return response.data[0]

    except HTTPException:
        raise
    except Exception:
        logger.exception("Supplier status update failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to update supplier status."
        )