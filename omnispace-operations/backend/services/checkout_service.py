
import logging

from fastapi import HTTPException, status
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase


logger = logging.getLogger(__name__)


def create_online_order(
    customer_id: int,
    items: list[dict],
    fulfillment_method: str,
    payment_method: str,
    shipping_address: str | None = None,
    discount_code_id: int | None = None
):
    try:
        params = {
            "p_customer_id": customer_id,
            "p_items": items,
            "p_fulfillment_method": fulfillment_method,
            "p_payment_method": payment_method,
            "p_shipping_address": shipping_address,
            "p_discount_code_id": discount_code_id
        }

        response = (
            admin_supabase.rpc("create_online_order", params)
            .execute()
        )

        order = response.data

        payment = None

        if order and order.get("sale_id") and order.get("total_amount", 0) > 0:
            try:
                payment_response = (
                    admin_supabase
                    .table("payment_transactions")
                    .select("id, payment_method, amount, status, expires_at")
                    .eq("sale_id", order["sale_id"])
                    .maybe_single()
                    .execute()
                )

                payment_record = payment_response.data

                if payment_record:
                    is_offline = payment_method in ("COD", "Cash")

                    payment = {
                        **payment_record,
                        "simulation": True,
                        "payment_flow": (
                            "offline" if is_offline else "simulated"
                        ),
                        "available_actions": (
                            [] if is_offline else ["Successful", "Failed"]
                        )
                    }
            except Exception:
                logger.exception("Order created; optional payment detail lookup failed")

        return {
            "message": "Order created successfully.",
            "order": order,
            "payment": payment
        }

    except APIError:
        logger.exception("Online order creation failed")

        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to create order. Check your cart, payment, and checkout details."
        )

    except Exception:
        logger.exception("Unexpected online checkout error")

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to process checkout."
        )
