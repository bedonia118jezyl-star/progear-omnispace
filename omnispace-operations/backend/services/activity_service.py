import logging

from fastapi import HTTPException

from backend.supabase_client import admin_supabase

logger = logging.getLogger(__name__)


def get_classifications():
    try:
        response = (
            admin_supabase.table("activity_classifications")
            .select("*")
            .order("name")
            .execute()
        )
        return response.data

    except Exception:
        logger.exception("Classification retrieval failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve classifications."
        )


def get_activities(classification_id: int | None = None):
    try:
        query = (
            admin_supabase.table("activities")
            .select("*")
            .order("name")
        )

        if classification_id is not None:
            mapping = (
                admin_supabase.table("activity_classification_map")
                .select("activity_id")
                .eq("classification_id", classification_id)
                .execute()
            )

            activity_ids = [
                item["activity_id"] for item in mapping.data
            ]

            if not activity_ids:
                return []

            query = query.in_("id", activity_ids)

        response = query.execute()
        return response.data

    except Exception:
        logger.exception("Activity retrieval failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve activities."
        )