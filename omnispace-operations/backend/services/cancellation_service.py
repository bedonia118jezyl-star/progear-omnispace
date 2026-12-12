import logging
from typing import Any

from fastapi import HTTPException

from backend.supabase_client import admin_supabase


logger = logging.getLogger(__name__)


def _execute_rpc(
    function_name: str,
    params: dict[str, Any],
):
    try:
        response = admin_supabase.rpc(
            function_name,
            params,
        ).execute()

        return response.data

    except Exception as exc:
        logger.exception(
            "Cancellation RPC failed: %s",
            function_name,
        )

        message = getattr(exc, "message", None)

        raise HTTPException(
            status_code=400,
            detail=message or "Unable to process cancellation request.",
        ) from exc


def request_order_cancellation(
    sale_id: int,
    customer_id: int,
    reason: str,
):
    return _execute_rpc(
        "request_order_cancellation",
        {
            "p_sale_id": sale_id,
            "p_reason": reason,
            "p_customer_id": customer_id,
        },
    )


def process_order_cancellation(
    cancellation_id: int,
    staff_id: int,
    approve: bool,
    refund_method: str | None = None,
    notes: str | None = None,
):
    return _execute_rpc(
        "process_order_cancellation",
        {
            "p_cancellation_id": cancellation_id,
            "p_processed_by": staff_id,
            "p_approve": approve,
            "p_refund_method": refund_method,
            "p_notes": notes,
        },
    )


def complete_order_cancellation_refund(
    refund_id: int,
    staff_id: int,
    reference_number: str | None = None,
    notes: str | None = None,
):
    return _execute_rpc(
        "complete_order_cancellation_refund",
        {
            "p_refund_id": refund_id,
            "p_processed_by": staff_id,
            "p_reference_number": reference_number,
            "p_notes": notes,
        },
    )


def get_cancellations(
    status_filter: str | None = None,
):
    try:
        query = (
            admin_supabase
            .table("order_cancellations")
            .select("*")
            .order("requested_at", desc=True)
            .limit(100)
        )

        if status_filter:
            query = query.eq("status", status_filter)

        response = query.execute()
        cancellations = response.data or []

        # Attach only refunds belonging to each cancellation.
        for cancellation in cancellations:
            refund_response = (
                admin_supabase
                .table("refund_transactions")
                .select(
                    "id,cancellation_id,amount,refund_method,status,"
                    "reference_number,notes,created_at"
                )
                .eq("cancellation_id", cancellation["id"])
                .order("created_at", desc=True)
                .execute()
            )
            cancellation["refunds"] = refund_response.data or []

        return cancellations

    except Exception as exc:
        logger.exception("Unable to retrieve cancellations.")

        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve cancellation records.",
        ) from exc