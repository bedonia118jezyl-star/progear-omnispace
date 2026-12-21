import logging

from fastapi import HTTPException
from postgrest.exceptions import APIError

from backend.services.product_service import _set_availability
from backend.supabase_client import admin_supabase

logger = logging.getLogger(__name__)


def list_managed_products(offset: int = 0, page_size: int = 100, status_filter: str = "all", search: str | None = None, department_id: int | None = None, brand_id: int | None = None, audience: str | None = None):
    try:
        query = (
            admin_supabase.table("products")
            .select("*, departments(name), brands(name), product_variants(*, inventory_stock(quantity_on_hand, quantity_reserved, inventory_locations(code, is_active))), product_audiences(audience)")
            .order("name")
        )
        if status_filter == "active":
            query = query.eq("is_active", True)
        elif status_filter == "inactive":
            query = query.eq("is_active", False)
        if search:
            query = query.ilike("name", f"%{search}%")
        if department_id:
            query = query.eq("department_id", department_id)
        if brand_id:
            query = query.eq("brand_id", brand_id)
        response = query.range(offset, offset + page_size - 1).execute()
        if audience:
            response.data = [p for p in response.data if any(a.get("audience") == audience for a in p.get("product_audiences", []))]
        for product in response.data or []:
            _set_availability(product)
        return response.data or []
    except Exception:
        logger.exception("Managed product listing failed")
        raise HTTPException(status_code=500, detail="Unable to load managed products.")


def get_managed_product(product_id: int):
    try:
        response = (
            admin_supabase.table("products")
            .select("*, departments(name), brands(name), product_variants(*, inventory_stock(quantity_on_hand, quantity_reserved, inventory_locations(code, is_active))), product_audiences(*), product_activities(activity_id)")
            .eq("id", product_id)
            .maybe_single()
            .execute()
        )
        if not response.data:
            raise HTTPException(status_code=404, detail="Product not found.")
        _set_availability(response.data)
        return response.data
    except HTTPException:
        raise
    except Exception:
        logger.exception("Managed product retrieval failed")
        raise HTTPException(status_code=500, detail="Unable to retrieve product details.")


def set_product_active(product_id: int, is_active: bool, actor_staff_id: int):
    try:
        response = admin_supabase.rpc(
            "set_product_active",
            {
                "p_product_id": product_id,
                "p_is_active": is_active,
                "p_actor_staff_id": actor_staff_id,
            },
        ).execute()
        if not response.data:
            raise HTTPException(status_code=404, detail="Product not found.")
        return response.data
    except HTTPException:
        raise
    except APIError:
        logger.exception("Product status update was rejected")
        raise HTTPException(status_code=409, detail="Product status could not be changed. Verify the product and staff access state.")
    except Exception:
        logger.exception("Product status update failed")
        raise HTTPException(status_code=500, detail="Unable to change product status.")
