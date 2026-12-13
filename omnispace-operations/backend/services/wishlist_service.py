
import logging

from fastapi import HTTPException, status
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase

logger = logging.getLogger(__name__)


def get_wishlist(customer_id: int):
    try:
        wishlist_response = (
            admin_supabase.table("customer_wishlists")
            .select("id, product_id, created_at")
            .eq("customer_id", customer_id)
            .order("created_at", desc=True)
            .execute()
        )

        wishlist_items = wishlist_response.data or []

        if not wishlist_items:
            return {
                "count": 0,
                "items": []
            }

        product_ids = list({
            item["product_id"] for item in wishlist_items
        })

        products_response = (
            admin_supabase.table("products")
            .select("id, name, slug, image_url, is_active")
            .in_("id", product_ids)
            .execute()
        )

        products = {
            product["id"]: product
            for product in (products_response.data or [])
        }

        items = []

        for item in wishlist_items:
            product = products.get(item["product_id"])

            if product and product["is_active"]:
                items.append({
                    "wishlist_id": item["id"],
                    "product": product,
                    "created_at": item["created_at"]
                })

        return {
            "count": len(items),
            "items": items
        }

    except APIError as error:
        logger.exception("Failed to retrieve customer wishlist.")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve wishlist."
        ) from error



def add_to_wishlist(customer_id: int, product_id: int):
    try:
        # 1. Verify that the product exists and is active.
        product_response = (
            admin_supabase.table("products")
            .select("id, name, is_active")
            .eq("id", product_id)
            .execute()
        )

        product = (
            product_response.data[0]
            if product_response.data
            else None
        )

        if not product or not product.get("is_active"):
            raise HTTPException(
                status_code=404,
                detail="Active product not found."
            )

        # 2. Check whether the product is already in the wishlist.
        existing_response = (
            admin_supabase.table("customer_wishlists")
            .select("id")
            .eq("customer_id", customer_id)
            .eq("product_id", product_id)
            .execute()
        )

        if existing_response.data:
            raise HTTPException(
                status_code=409,
                detail="Product is already in your wishlist."
            )

        # 3. Insert the wishlist item.
        response = (
            admin_supabase.table("customer_wishlists")
            .insert({
                "customer_id": customer_id,
                "product_id": product_id
            })
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=500,
                detail="Wishlist item could not be created."
            )

        return {
            "message": "Product added to wishlist.",
            "item": response.data[0]
        }

    except HTTPException:
        raise

    except APIError as error:
        logger.exception("Failed to add product to wishlist.")
        raise HTTPException(
            status_code=400,
            detail="Unable to add product to wishlist."
        ) from error



def remove_from_wishlist(customer_id: int, product_id: int):
    try:
        response = (
            admin_supabase.table("customer_wishlists")
            .delete()
            .eq("customer_id", customer_id)
            .eq("product_id", product_id)
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=404,
                detail="Wishlist item not found."
            )

        return {
            "message": "Product removed from wishlist."
        }

    except HTTPException:
        raise
    except APIError as error:
        logger.exception("Failed to remove wishlist item.")
        raise HTTPException(
            status_code=500,
            detail="Unable to remove wishlist item."
        ) from error
