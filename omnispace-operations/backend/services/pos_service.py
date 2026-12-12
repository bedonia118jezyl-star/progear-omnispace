import logging

from fastapi import HTTPException
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase

logger = logging.getLogger(__name__)


def get_pos_catalog():
    try:
        locations_response = (
            admin_supabase.table("inventory_locations")
            .select("id, name, code, location_type")
            .eq("is_active", True)
            .eq("location_type", "Store")
            .order("name")
            .execute()
        )

        products_response = (
            admin_supabase.table("products")
            .select(
                "id, name, image_url, brands(name), "
                "product_variants(id, sku, size, color, price, is_active)"
            )
            .eq("is_active", True)
            .order("name")
            .execute()
        )

        stock_response = (
            admin_supabase.table("inventory_stock")
            .select("variant_id, location_id, quantity_on_hand, quantity_reserved")
            .execute()
        )

        return {
            "locations": locations_response.data,
            "products": products_response.data,
            "stock": stock_response.data,
        }
    except Exception as error:
        logger.exception("POS catalog retrieval failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve POS catalog.",
        ) from error


def create_pos_sale(sale, staff_id: int):
    try:
        result = admin_supabase.rpc(
            "create_pos_sale",
            {
                "p_staff_id": staff_id,
                "p_location_id": sale.location_id,
                "p_items": [
                    item.model_dump()
                    for item in sale.items
                ],
                "p_payment_method": sale.payment_method,
                "p_amount_tendered": (
                    str(sale.amount_tendered)
                    if sale.amount_tendered is not None
                    else None
                ),
                "p_customer_id": sale.customer_id,
                "p_reference_number": sale.reference_number,
                "p_notes": sale.notes,
            },
        ).execute()

        return result.data

    except APIError as error:
        raise HTTPException(
            status_code=400,
            detail="POS sale could not be completed. Check stock, payment and location details.",
        ) from error
    except HTTPException:
        raise
    except Exception as error:
        logger.exception("POS sale processing failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to process POS sale.",
        ) from error
