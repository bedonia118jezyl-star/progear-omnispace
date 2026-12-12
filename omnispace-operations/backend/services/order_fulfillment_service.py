
import logging

from fastapi import HTTPException, status

from backend.supabase_client import admin_supabase


logger = logging.getLogger(__name__)


def update_order_fulfillment(
    fulfillment_id: int,
    action: str,
    staff_id: int,
    tracking_number: str | None = None,
    notes: str | None = None
):
    try:
        response = admin_supabase.rpc(
            "update_order_fulfillment",
            {
                "p_fulfillment_id": fulfillment_id,
                "p_action": action,
                "p_performed_by": staff_id,
                "p_tracking_number": tracking_number,
                "p_notes": notes
            }
        ).execute()

        return response.data

    except Exception:
        logger.exception(
            "Unable to update order fulfillment: %s",
            fulfillment_id
        )

        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to update order fulfillment."
        )
