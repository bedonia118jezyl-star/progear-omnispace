import logging

from fastapi import HTTPException

from backend.supabase_client import admin_supabase

logger = logging.getLogger(__name__)


def get_departments():
    try:
        response = (
            admin_supabase.table("departments")
            .select("*")
            .order("name")
            .execute()
        )
        return response.data

    except Exception:
        logger.exception("Department retrieval failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve departments."
        )