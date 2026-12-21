import logging

from fastapi import HTTPException
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase
from backend.schemas.purchase import (
    PurchaseCreate,
    PurchaseUpdate,
    PurchaseReceive
)

logger = logging.getLogger(__name__)


def get_purchases(status=None, supplier_id=None):
    try:
        query = (
            admin_supabase.table("purchases")
            .select("*, suppliers(*), purchase_items(*), purchase_receipts(purchase_receipt_items(purchase_item_id,quantity_received))")
        )

        if status:
            query = query.eq("status", status)

        if supplier_id:
            query = query.eq("supplier_id", supplier_id)

        return query.order("created_at", desc=True).execute().data

    except Exception:
        logger.exception("Purchase retrieval failed")
        raise HTTPException(500, "Unable to retrieve purchases.")


def get_purchase(purchase_id: int):
    try:
        response = (
            admin_supabase.table("purchases")
            .select(
                "*, suppliers(*), purchase_items(*), "
                "purchase_receipts(*, purchase_receipt_items(*))"
            )
            .eq("id", purchase_id)
            .single()
            .execute()
        )
        return response.data

    except Exception:
        logger.exception("Failed to retrieve purchase")
        raise HTTPException(
            status_code=404,
            detail="Purchase not found."
        )


def create_purchase(purchase: PurchaseCreate, staff_id: int):
    try:
        data = purchase.model_dump(mode="python")

        data["items"] = [
            {
                **item,
                "unit_cost": float(item["unit_cost"])
            }
            for item in data["items"]
        ]

        response = admin_supabase.rpc(
            "create_purchase",
            {
                "p_supplier_id": data["supplier_id"],
                "p_purchase_date": data["purchase_date"],
                "p_notes": data["notes"],
                "p_items": data["items"],
                "p_staff_id": staff_id,
            }
        ).execute()

        return {
            "message": "Draft purchase created successfully.",
            "purchase_id": response.data
        }

    except APIError:
        logger.exception("Purchase creation validation failed")
        raise HTTPException(400, "Unable to create purchase. Check the supplied values.")
    except Exception:
        logger.exception("Purchase creation failed")
        raise HTTPException(500, "Unable to create purchase.")


def update_purchase(purchase_id: int, purchase: PurchaseUpdate, staff_id: int):
    try:
        current = get_purchase(purchase_id)

        if current["status"] != "Draft":
            raise HTTPException(400, "Only draft purchases can be edited.")

        changes = purchase.model_dump(exclude_unset=True, mode="json")

        items = changes.get("items")
        if items is None:
            items = [
                {
                    "variant_id": item["variant_id"],
                    "quantity": item["quantity"],
                    "unit_cost": item["unit_cost"]
                }
                for item in current["purchase_items"]
            ]

        response = admin_supabase.rpc(
            "update_purchase",
            {
                "p_purchase_id": purchase_id,
                "p_supplier_id": changes.get(
                    "supplier_id", current["supplier_id"]
                ),
                "p_purchase_date": changes.get(
                    "purchase_date", current["purchase_date"]
                ),
                "p_notes": changes.get("notes", current["notes"]),
                "p_items": items,
                "p_staff_id": staff_id,
            }
        ).execute()

        return {
            "message": "Purchase updated successfully.",
            "purchase_id": response.data
        }

    except HTTPException:
        raise
    except APIError:
        logger.exception("Purchase update validation failed")
        raise HTTPException(400, "Unable to update purchase. Check the supplied values.")
    except Exception:
        logger.exception("Purchase update failed")
        raise HTTPException(500, "Unable to update purchase.")


def change_purchase_status(purchase_id: int, action: str, staff_id: int):
    functions = {
        "submit": "submit_purchase",
        "cancel": "cancel_purchase"
    }

    if action not in functions:
        raise HTTPException(400, "Invalid purchase action.")

    try:
        response = admin_supabase.rpc(
            functions[action],
            {
                "p_purchase_id": purchase_id,
                "p_staff_id": staff_id,
            }
        ).execute()

        return {
            "message": (
                "Purchase submitted successfully."
                if action == "submit"
                else "Purchase cancelled successfully."
            ),
            "purchase_id": response.data
        }

    except APIError:
        logger.exception("Purchase status change failed")
        raise HTTPException(400, "Unable to change purchase status.")
    except Exception:
        logger.exception("Purchase status change failed")
        raise HTTPException(500, "Unable to change purchase status.")


def receive_purchase(
    purchase_id: int,
    receipt: PurchaseReceive,
    staff_id: int
):
    try:
        data = receipt.model_dump(mode="python")

        data["items"] = [
            {
                **item,
                "unit_cost": float(item["unit_cost"])
            }
            for item in data["items"]
        ]

        response = admin_supabase.rpc(
            "receive_purchase",
            {
                "p_purchase_id": purchase_id,
                "p_location_id": data["location_id"],
                "p_staff_id": staff_id,
                "p_receipt_number": data["receipt_number"],
                "p_items": data["items"],
                "p_notes": data["notes"],
            }
        ).execute()

        return {
            "message": "Purchase received successfully.",
            "receipt_id": response.data
        }

    except APIError:
        logger.exception("Purchase receiving failed")
        raise HTTPException(
            status_code=400,
            detail="Unable to receive purchase. Check the supplied values."
        )

    except Exception:
        logger.exception("Purchase receiving failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to process purchase receipt."
        )