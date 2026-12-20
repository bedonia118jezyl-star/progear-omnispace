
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


def _quote_params(customer_id, order):
    return {
        "p_customer_id": customer_id,
        "p_items": sorted([i.model_dump() for i in order.items], key=lambda i: i["variant_id"]),
        "p_fulfillment": order.fulfillment_method,
        "p_payment": order.payment_method,
        "p_address": order.shipping_address.strip() if order.shipping_address else None,
        "p_code": order.discount_code.strip() if order.discount_code else None,
    }


def _checkout_rpc(name, params):
    try:
        return admin_supabase.rpc(name, params).execute().data
    except APIError as exc:
        # P0001 = raised business validation and transaction rolled back. Do
        # not classify a lost response or backend/network failure as a rejection.
        if exc.code == "P0001":
            raise HTTPException(status_code=409, detail=exc.message) from exc
        logger.exception("Checkout RPC failed: %s", name)
        raise HTTPException(status_code=503, detail="Checkout is temporarily unavailable. Check or retry the same checkout.") from exc
    except Exception as exc:
        logger.exception("Checkout result unavailable: %s", name)
        raise HTTPException(status_code=503, detail="Checkout could not be confirmed. Retry the same checkout.") from exc


def quote_checkout(customer_id, order):
    return _checkout_rpc("customer_checkout_quote", _quote_params(customer_id, order))


def confirm_checkout(customer_id, order):
    params = _quote_params(customer_id, order)
    params.update(p_attempt=str(order.attempt_id), p_expected=order.expected)
    return {"order": _checkout_rpc("confirm_customer_checkout", params)}


def recover_checkout(customer_id, attempt_id):
    try:
        row = admin_supabase.table("customer_checkout_attempts").select("result").eq(
            "customer_id", customer_id
        ).eq("attempt_id", attempt_id).limit(1).execute().data or []
        return {"order": row[0]["result"] if row else None}
    except Exception as exc:
        logger.exception("Checkout recovery unavailable")
        raise HTTPException(status_code=503, detail="Unable to check this checkout yet. Please retry.") from exc
