import logging

from fastapi import HTTPException
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase
from backend.schemas.brand import BrandCreate, BrandUpdate

logger = logging.getLogger(__name__)


def get_brands():
    try:
        response = (
            admin_supabase.table("brands")
            .select("*")
            .order("name")
            .execute()
        )
        return response.data

    except Exception:
        logger.exception("Brand listing failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve brands."
        )


def create_brand(brand: BrandCreate):
    try:
        response = (
            admin_supabase.table("brands")
            .insert({"name": brand.name.strip()})
            .execute()
        )

        return {
            "message": "Brand created successfully.",
            "brand": response.data[0]
        }

    except APIError:
        logger.exception("Brand creation failed")
        raise HTTPException(
            status_code=400,
            detail="Unable to create brand. Check whether the brand already exists."
        )

    except Exception:
        logger.exception("Brand creation failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to create brand."
        )


def update_brand(brand_id: int, brand: BrandUpdate):
    try:
        response = (
            admin_supabase.table("brands")
            .update({"name": brand.name.strip()})
            .eq("id", brand_id)
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=404,
                detail="Brand not found."
            )

        return {
            "message": "Brand updated successfully.",
            "brand": response.data[0]
        }

    except HTTPException:
        raise

    except APIError:
        logger.exception("Brand update failed")
        raise HTTPException(
            status_code=400,
            detail="Invalid brand update."
        )

    except Exception:
        logger.exception("Brand update failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to update brand."
        )