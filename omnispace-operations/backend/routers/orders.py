
import logging

from typing import Literal
from pydantic import BaseModel
from backend.services.order_fulfillment_service import update_order_fulfillment

from fastapi import APIRouter, Depends, HTTPException, status

from backend.auth import get_current_user
from backend.user_service import identify_customer
from backend.supabase_client import admin_supabase
from backend.permissions import ROLE_PERMISSIONS, require_permission
from fastapi import APIRouter, Depends, HTTPException, Query, status


logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/orders",
    tags=["Customer Orders"]
)


class FulfillmentUpdateRequest(BaseModel):
    action: Literal["accept", "prepare", "complete"]
    tracking_number: str | None = None
    notes: str | None = None

@router.get("/")
def get_customer_orders(
    offset: int = Query(default=0, ge=0),
    page_size: int = Query(default=20, ge=1, le=100),
    search: str = Query(default="", max_length=100),
    status_filter: str = Query(default="", max_length=64),
    sort: Literal["newest", "oldest"] = "newest",
    auth_user=Depends(get_current_user),
):
    current_user = identify_customer(auth_user)
    if current_user["account_type"] != "customer":
        raise HTTPException(status_code=403, detail="Only customers can view their orders.")
    try:
        ids = admin_supabase.rpc("customer_order_index", {
            "p_customer_id": current_user["customer_id"], "p_search": search.strip(),
            "p_status": status_filter, "p_sort": sort, "p_offset": offset,
            "p_limit": page_size + 1,
        }).execute().data or []
        has_more = len(ids) > page_size
        ids = ids[:page_size]
        orders = []
        if ids:
            rows = admin_supabase.table("sales").select(
                "id,order_number,status,payment_status,payment_method,subtotal,discount,"
                "delivery_fee,tax_amount,total_amount,fulfillment_method,created_at,order_date,"
                "fulfillment:order_fulfillments(status),payment:payment_transactions(status),"
                "items:sale_items(id,variant_id,quantity,unit_price,subtotal,discount_amount,"
                "variant:product_variants(id,sku,size,color,material,product:products(id,name,slug,image_url)))"
            ).eq("customer_id", current_user["customer_id"]).eq("sales_channel","Online").in_("id",ids).execute().data or []
            by_id = {o["id"]: o for o in rows}
            for order_id in ids:
                o = by_id.get(order_id)
                if not o:
                    continue
                for key in ("payment","fulfillment"):
                    if isinstance(o.get(key),list):
                        o[key] = o[key][0] if o[key] else None
                for item in o.get("items",[]):
                    variant = item.get("variant") or {}
                    item["product"] = variant.pop("product",None)
                orders.append(o)
        return {"orders":orders,"count":len(orders),"offset":offset,"page_size":page_size,"has_more":has_more}
    except Exception:
        logger.exception("Unable to retrieve customer order history.")
        raise HTTPException(status_code=500, detail="Unable to retrieve order history.")


@router.get("/staff/attention")
def staff_attention(staff=Depends(require_permission("dashboard.view"))):
    """Only return counts for queues this staff member may open."""
    allowed = ROLE_PERMISSIONS.get(staff["role"], set())
    result = {}
    for label, permission, table, statuses in (
        ("Pending store acceptance", "orders.fulfillment.view", "order_fulfillments", ["Pending Store Acceptance"]),
        ("Awaiting fulfillment", "orders.fulfillment.view", "order_fulfillments", ["Ready to Pick & Pack", "Ready for Pickup", "Shipped"]),
        ("Pending payments", "payments.collect", "payment_transactions", ["Pending"]),
        ("Open purchase orders", "purchases.view", "purchases", ["Submitted", "Partially Received"]),
        ("Pending returns", "returns.view", "returns", ["Pending"]),
        ("Pending reviews", "reviews.moderate", "product_reviews", ["Pending"]),
    ):
        if "*" not in allowed and permission not in allowed:
            continue
        try:
            result[label] = (
                admin_supabase.table(table).select("id", count="exact")
                .in_("status", statuses).limit(1).execute().count
            )
        except Exception:
            logger.warning("Could not retrieve queue count for %s", table)
            result[label] = None
    return result


@router.get("/staff/queue")
def get_staff_order_queue(
    status_filter: str | None = None,
    offset: int = Query(default=0, ge=0),
    page_size: int = Query(default=50, ge=1, le=100),
    staff=Depends(
        require_permission("orders.fulfillment.view")
    )
):
    try:
        # Filter fulfillment status in the database before pagination.
        if status_filter:
            fulfillment_select = (
                "id, order_number, customer_id, status, "
                "payment_status, payment_method, subtotal, "
                "discount, delivery_fee, tax_amount, total_amount, "
                "fulfillment_method, shipping_address, created_at, "
                "fulfillment:order_fulfillments!inner(*,events:order_fulfillment_history(new_status,created_at))"
            )
        else:
            fulfillment_select = (
                "id, order_number, customer_id, status, "
                "payment_status, payment_method, subtotal, "
                "discount, delivery_fee, tax_amount, total_amount, "
                "fulfillment_method, shipping_address, created_at, "
                "fulfillment:order_fulfillments(*,events:order_fulfillment_history(new_status,created_at))"
            )

        fulfillment_select += (
            ",items:sale_items(quantity,variant:product_variants("
            "sku,size,color,product:products(id,name,slug,image_url)))"
        )

        query = (
            admin_supabase
            .table("sales")
            .select(fulfillment_select, count="exact")
            .eq("sales_channel", "Online")
            .order("created_at", desc=True)
        )

        if status_filter:
            query = query.eq(
                "fulfillment.status",
                status_filter
            )

        response = (
            query
            .range(offset, offset + page_size - 1)
            .execute()
        )

        orders = response.data or []

        # Preserve the existing response shape.
        for order in orders:
            fulfillment = order.get("fulfillment")

            if isinstance(fulfillment, list):
                fulfillment = (
                    fulfillment[0] if fulfillment else None
                )

            order["fulfillment"] = fulfillment

        total_count = (
            response.count
            if response.count is not None
            else len(orders)
        )

        return {
            "message": "Staff order queue retrieved successfully.",
            "count": len(orders),
            "total_count": total_count,
            "offset": offset,
            "page_size": page_size,
            "has_more": offset + len(orders) < total_count,
            "orders": orders
        }

    except Exception:
        logger.exception("Unable to retrieve staff order queue.")

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to retrieve staff order queue."
        )




@router.patch("/fulfillments/{fulfillment_id}")
def update_staff_order_fulfillment(
    fulfillment_id: int,
    request: FulfillmentUpdateRequest,
    staff=Depends(
        require_permission("orders.fulfillment.update")
    )
):
    fulfillment = update_order_fulfillment(
        fulfillment_id=fulfillment_id,
        action=request.action,
        staff_id=staff["staff_id"],
        tracking_number=request.tracking_number,
        notes=request.notes
    )

    return {
        "message": "Order fulfillment updated successfully.",
        "fulfillment": fulfillment
    }


@router.get("/{sale_id}")
def get_customer_order_details(
    sale_id: int,
    auth_user=Depends(get_current_user)
):
    current_user = identify_customer(auth_user)

    if current_user["account_type"] != "customer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only customer accounts can view customer orders."
        )

    try:
        # 1. Retrieve the order and verify customer ownership.
        sale_response = (
            admin_supabase
            .table("sales")
            .select(
                "id, order_number, status, payment_status, "
                "payment_method, subtotal, discount, delivery_fee, "
                "tax_rate, tax_amount, total_amount, "
                "fulfillment_method, shipping_address, created_at, order_date"
            )
            .eq("id", sale_id)
            .eq("customer_id", current_user["customer_id"])
            .eq("sales_channel", "Online")
            .maybe_single()
            .execute()
        )

        sale = sale_response.data

        if not sale:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Order not found."
            )

        # 2. Retrieve order items.
        items_response = (
            admin_supabase
            .table("sale_items")
            .select("id, variant_id, quantity, unit_price, subtotal, discount_amount")
            .eq("sale_id", sale_id)
            .execute()
        )

        items = items_response.data or []

        # 3. Retrieve product variant information.
        variant_ids = list({
            item["variant_id"] for item in items
        })

        variants = []
        products = {}

        if variant_ids:
            variant_response = (
                admin_supabase
                .table("product_variants")
                .select("id, product_id, sku, size, color, material")
                .in_("id", variant_ids)
                .execute()
            )

            variants = variant_response.data or []

            product_ids = list({
                variant["product_id"] for variant in variants
            })

            if product_ids:
                product_response = (
                    admin_supabase
                    .table("products")
                    .select("id, name, slug, image_url")
                    .in_("id", product_ids)
                    .execute()
                )

                products = {
                    product["id"]: product
                    for product in (product_response.data or [])
                }

        variants_by_id = {
            variant["id"]: variant
            for variant in variants
        }

        # Attach product and variant details to each order item.
        for item in items:
            variant = variants_by_id.get(item["variant_id"])

            item["variant"] = variant

            item["product"] = (
                products.get(variant["product_id"])
                if variant else None
            )

        # 4. Retrieve payment information.
        payment_response = (
            admin_supabase
            .table("payment_transactions")
            .select(
                "id, payment_method, amount, status, "
                "reference_number, expires_at, paid_at, created_at"
            )
            .eq("sale_id", sale_id)
            .maybe_single()
            .execute()
        )

        # 5. Retrieve fulfillment information.
        fulfillment_response = (
            admin_supabase
            .table("order_fulfillments")
            .select(
                "id, location_id, fulfillment_method, status, tracking_number, assigned_at, "
                "accepted_at, ready_at, shipped_at, completed_at, created_at"
            )
            .eq("sale_id", sale_id)
            .maybe_single()
            .execute()
        )

        fulfillment = fulfillment_response.data

        # 6. Retrieve fulfillment history.
        fulfillment_history = []

        if fulfillment:
            history_response = (
                admin_supabase
                .table("order_fulfillment_history")
                .select("previous_status, new_status, event_type, created_at")
                .eq("fulfillment_id", fulfillment["id"])
                .order("created_at")
                .execute()
            )

            fulfillment_history = history_response.data or []

        # All child records derive from the already owner-checked online sale.
        location = None
        if fulfillment and fulfillment.get("location_id"):
            location_rows = admin_supabase.table("inventory_locations").select(
                "id,name,code,address"
            ).eq("id",fulfillment["location_id"]).limit(1).execute().data or []
            location = location_rows[0] if location_rows else None
        cancellations = admin_supabase.table("order_cancellations").select(
            "id,status,reason,requested_at,processed_at"
        ).eq("sale_id",sale_id).order("requested_at",desc=True).execute().data or []
        returns = admin_supabase.table("returns").select(
            "id,return_number,status,return_reason,return_date,refund_amount,approved_at"
        ).eq("sale_id",sale_id).order("return_date",desc=True).execute().data or []
        refunds = []
        for field, records in (("return_id",returns),("cancellation_id",cancellations)):
            if records:
                refunds += admin_supabase.table("refund_transactions").select(
                    "id,return_id,cancellation_id,amount,refund_method,status,reference_number,processed_at,created_at"
                ).in_(field,[r["id"] for r in records]).execute().data or []
        can_cancel = (
            sale["status"] in ("Pending","Confirmed","Processing")
            and fulfillment is not None
            and fulfillment["status"] in ("Pending Store Acceptance","Ready to Pick & Pack")
            and not any(r["status"] in ("Pending","Approved","Completed") for r in cancellations)
        )
        return {
            "message": "Order details retrieved successfully.",
            "order": sale,
            "items": items,
            "payment": payment_response.data,
            "fulfillment": fulfillment,
            "fulfillment_history": fulfillment_history,
            "location": location, "cancellations": cancellations, "returns": returns,
            "refunds": refunds, "can_cancel":can_cancel
        }

    except HTTPException:
        raise

    except Exception:
        logger.exception("Unable to retrieve customer order details.")

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to retrieve order details."
        )
