
import logging
from datetime import date, datetime, time, timedelta
from datetime import date, timedelta
from decimal import Decimal

from fastapi import HTTPException

from backend.supabase_client import admin_supabase


logger = logging.getLogger(__name__)


def _fetch_date_range(table: str, date_column: str, start_date: date, end_date: date):
    """Retrieve records within an inclusive date range."""
    try:
        end_exclusive = end_date + timedelta(days=1)

        response = (
            admin_supabase.table(table)
            .select("*")
            .gte(date_column, start_date.isoformat())
            .lt(date_column, end_exclusive.isoformat())
            .execute()
        )

        return response.data or []

    except Exception:
        logger.exception("Report data retrieval failed: %s", table)
        raise HTTPException(
            status_code=500,
            detail=f"Unable to retrieve {table} report data."
        )


def _to_decimal(value) -> Decimal:
    return Decimal(str(value or 0))



def get_sales_report(start_date: date, end_date: date):
    """
    Sales performance based on fully paid or refunded orders.

    Sales are grouped by order date.
    Refunds are grouped by successful processing date.
    """

    sales = _fetch_date_range(
        "sales", "order_date", start_date, end_date
    )

    refunds = _fetch_date_range(
        "refund_transactions", "processed_at",
        start_date, end_date
    )

    # Only fully paid or fully refunded orders count as paid sales.
    eligible_sales = [
        sale for sale in sales
        if sale.get("payment_status") in ("Paid", "Refunded")
        and sale.get("status") != "Cancelled"
    ]

    # Retrieve payment transactions linked to the refunds.
    payment_ids = list({
        refund["payment_transaction_id"]
        for refund in refunds
        if refund.get("status") == "Successful"
    })

    payment_to_sale = {}

    if payment_ids:
        try:
            response = (
                admin_supabase.table("payment_transactions")
                .select("id, sale_id")
                .in_("id", payment_ids)
                .execute()
            )

            payment_to_sale = {
                payment["id"]: payment["sale_id"]
                for payment in (response.data or [])
            }

        except Exception:
            logger.exception(
                "Refund payment transaction lookup failed."
            )
            raise HTTPException(
                status_code=500,
                detail="Unable to retrieve refund payment references."
            )

    successful_refunds = Decimal("0")

    for refund in refunds:
        if refund.get("status") != "Successful":
            continue

        successful_refunds += _to_decimal(
            refund.get("amount")
        )

    gross_sales = sum(
        (
            _to_decimal(sale.get("total_amount"))
            for sale in eligible_sales
        ),
        Decimal("0")
    )

    sales_by_channel = {}
    sales_by_payment_method = {}

    for sale in eligible_sales:
        channel = sale.get("sales_channel") or "Unspecified"
        method = sale.get("payment_method") or "Unspecified"
        amount = _to_decimal(sale.get("total_amount"))

        sales_by_channel[channel] = (
            sales_by_channel.get(channel, Decimal("0")) + amount
        )

        sales_by_payment_method[method] = (
            sales_by_payment_method.get(method, Decimal("0")) + amount
        )

    # Refunds are reported by their successful processing date.
    # They are not necessarily refunds for orders created in this period.
    linked_refund_sale_count = len({
        payment_to_sale[refund["payment_transaction_id"]]
        for refund in refunds
        if refund.get("status") == "Successful"
        and refund.get("payment_transaction_id") in payment_to_sale
    })

    return {
        "period": {
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat()
        },
        "transaction_count": len(eligible_sales),
        "gross_sales": float(gross_sales),
        "successful_refunds": float(successful_refunds),
        "net_sales_after_refunds": float(
            gross_sales - successful_refunds
        ),
        "refund_sale_count": linked_refund_sale_count,
        "sales_by_channel": {
            key: float(value)
            for key, value in sales_by_channel.items()
        },
        "sales_by_payment_method": {
            key: float(value)
            for key, value in sales_by_payment_method.items()
        },
        "data_note": (
            "Gross sales include fully paid and fully refunded orders "
            "within the order-date range. Successful refunds are "
            "grouped by processing date. Therefore, net sales combine "
            "two different date bases and should not be interpreted "
            "as a strict order-cohort calculation."
        )
    }



def get_inventory_report(start_date: date, end_date: date):
    """
    Current inventory snapshot plus movement activity
    recorded within the selected date range.
    """

    try:
        stock_response = (
            admin_supabase.table("inventory_stock")
            .select(
                "variant_id, location_id, quantity_on_hand, "
                "quantity_reserved, updated_at, "
                "inventory_locations(name), "
                "product_variants(sku, products(name))"
            )
            .order("location_id")
            .execute()
        )

        movement_response = (
            admin_supabase.table("inventory_movements")
            .select(
                "id, variant_id, location_id, movement_type, "
                "quantity_change, notes, created_at, "
                "inventory_locations(name), "
                "product_variants(sku, products(name))"
            )
            .gte("created_at", start_date.isoformat())
            .lt(
                "created_at",
                (end_date + timedelta(days=1)).isoformat()
            )
            .order("created_at", desc=True)
            .execute()
        )

        stock = stock_response.data or []
        movements = movement_response.data or []

        total_on_hand = 0
        total_reserved = 0
        low_stock_items = []
        out_of_stock_count = 0

        for item in stock:
            on_hand = int(item.get("quantity_on_hand") or 0)
            reserved = int(item.get("quantity_reserved") or 0)
            available = on_hand - reserved

            total_on_hand += on_hand
            total_reserved += reserved

            if available <= 5:
                variant = item.get("product_variants") or {}
                product = variant.get("products") or {}
                location = item.get("inventory_locations") or {}

                low_stock_items.append({
                    "variant_id": item.get("variant_id"),
                    "location_id": item.get("location_id"),
                    "product_name": product.get("name") or "Unknown Product",
                    "sku": variant.get("sku") or "—",
                    "location_name": location.get("name") or "Unknown Location",
                    "quantity_on_hand": on_hand,
                    "quantity_reserved": reserved,
                    "quantity_available": available
                })

            if available <= 0:
                out_of_stock_count += 1

        movements_by_type = {}

        for movement in movements:
            movement_type = (
                movement.get("movement_type") or "Unspecified"
            )

            quantity = int(movement.get("quantity_change") or 0)

            if movement_type not in movements_by_type:
                movements_by_type[movement_type] = {
                    "movement_count": 0,
                    "quantity_in": 0,
                    "quantity_out": 0,
                    "net_quantity": 0
                }

            summary = movements_by_type[movement_type]
            summary["movement_count"] += 1
            summary["net_quantity"] += quantity

            if quantity > 0:
                summary["quantity_in"] += quantity
            elif quantity < 0:
                summary["quantity_out"] += abs(quantity)

        total_movement_in = sum(
            item["quantity_in"]
            for item in movements_by_type.values()
        )

        total_movement_out = sum(
            item["quantity_out"]
            for item in movements_by_type.values()
        )

        recent_movements = []

        for movement in movements[:10]:
            variant = movement.get("product_variants") or {}
            product = variant.get("products") or {}
            location = movement.get("inventory_locations") or {}

            recent_movements.append({
                "id": movement.get("id"),
                "product_name": product.get("name") or "Unknown Product",
                "sku": variant.get("sku") or "—",
                "location_name": location.get("name") or "Unknown Location",
                "movement_type": movement.get("movement_type"),
                "quantity_change": movement.get("quantity_change"),
                "notes": movement.get("notes"),
                "created_at": movement.get("created_at")
            })

        return {
            "period": {
                "start_date": start_date.isoformat(),
                "end_date": end_date.isoformat()
            },
            "stock_snapshot": {
                "total_on_hand": total_on_hand,
                "total_reserved": total_reserved,
                "total_available": total_on_hand - total_reserved,
                "stock_records": len(stock),
                "low_stock_count": len(low_stock_items),
                "out_of_stock_count": out_of_stock_count,
                "low_stock_threshold": 5
            },
            "movement_summary": {
                "movement_count": len(movements),
                "quantity_in": total_movement_in,
                "quantity_out": total_movement_out,
                "net_quantity_change": (
                    total_movement_in - total_movement_out
                ),
                "by_type": movements_by_type
            },
            "low_stock_items": low_stock_items,
            "recent_movements": recent_movements,
            "data_note": (
                "Stock levels are the current inventory snapshot, "
                "not historical balances for the selected period. "
                "Movement totals include records created within the "
                "selected date range."
            )
        }

    except Exception:
        logger.exception("Inventory report retrieval failed.")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve inventory report."
        )


def get_purchasing_report(start_date: date, end_date: date):
    """
    Purchase order performance for the selected purchase-date range.

    Ordered cost is based on ordered quantity.
    Received cost is based on received quantity.
    """

    try:
        purchase_response = (
            admin_supabase.table("purchases")
            .select(
                "id, purchase_number, supplier_id, "
                "purchase_date, status"
            )
            .gte("purchase_date", start_date.isoformat())
            .lt(
                "purchase_date",
                (end_date + timedelta(days=1)).isoformat()
            )
            .order("purchase_date", desc=True)
            .execute()
        )

        purchases = purchase_response.data or []
        purchase_ids = [item["id"] for item in purchases]

        purchase_items = []

        if purchase_ids:
            items_response = (
                admin_supabase.table("purchase_items")
                .select(
                    "id, purchase_id, variant_id, "
                    "quantity, unit_cost, received_quantity"
                )
                .in_("purchase_id", purchase_ids)
                .execute()
            )

            purchase_items = items_response.data or []

        items_by_purchase = {}

        for item in purchase_items:
            purchase_id = item.get("purchase_id")
            items_by_purchase.setdefault(purchase_id, []).append(item)

        total_ordered_units = 0
        total_received_units = 0
        total_ordered_cost = Decimal("0")
        total_received_cost = Decimal("0")

        status_summary = {}
        order_details = []

        for purchase in purchases:
            purchase_id = purchase.get("id")
            status = purchase.get("status") or "Unspecified"
            items = items_by_purchase.get(purchase_id, [])

            ordered_units = 0
            received_units = 0
            ordered_cost = Decimal("0")
            received_cost = Decimal("0")

            for item in items:
                quantity = int(item.get("quantity") or 0)
                received_quantity = int(
                    item.get("received_quantity") or 0
                )
                unit_cost = _to_decimal(item.get("unit_cost"))

                ordered_units += quantity
                received_units += received_quantity

                ordered_cost += quantity * unit_cost
                received_cost += received_quantity * unit_cost

            outstanding_units = max(
                ordered_units - received_units, 0
            )

            total_ordered_units += ordered_units
            total_received_units += received_units
            total_ordered_cost += ordered_cost
            total_received_cost += received_cost

            if status not in status_summary:
                status_summary[status] = {
                    "purchase_count": 0,
                    "ordered_units": 0,
                    "received_units": 0,
                    "ordered_cost": Decimal("0"),
                    "received_cost": Decimal("0")
                }

            summary = status_summary[status]
            summary["purchase_count"] += 1
            summary["ordered_units"] += ordered_units
            summary["received_units"] += received_units
            summary["ordered_cost"] += ordered_cost
            summary["received_cost"] += received_cost

            order_details.append({
                "purchase_id": purchase_id,
                "purchase_number": purchase.get("purchase_number"),
                "supplier_id": purchase.get("supplier_id"),
                "purchase_date": purchase.get("purchase_date"),
                "status": status,
                "item_count": len(items),
                "ordered_units": ordered_units,
                "received_units": received_units,
                "outstanding_units": outstanding_units,
                "ordered_cost": float(ordered_cost),
                "received_cost": float(received_cost)
            })

        for summary in status_summary.values():
            summary["ordered_cost"] = float(summary["ordered_cost"])
            summary["received_cost"] = float(summary["received_cost"])

        outstanding_units = max(
            total_ordered_units - total_received_units, 0
        )

        outstanding_cost = (
            total_ordered_cost - total_received_cost
        )

        return {
            "period": {
                "start_date": start_date.isoformat(),
                "end_date": end_date.isoformat()
            },
            "summary": {
                "purchase_count": len(purchases),
                "ordered_units": total_ordered_units,
                "received_units": total_received_units,
                "outstanding_units": outstanding_units,
                "ordered_cost": float(total_ordered_cost),
                "received_cost": float(total_received_cost),
                "outstanding_cost": float(outstanding_cost)
            },
            "by_status": status_summary,
            "purchase_orders": order_details,
            "data_note": (
                "Ordered cost is calculated from purchase item "
                "quantity multiplied by unit cost. Received cost "
                "uses received_quantity multiplied by unit cost. "
                "These figures represent purchase order activity, "
                "not a valuation of current inventory."
            )
        }

    except Exception:
        logger.exception("Purchasing report retrieval failed.")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve purchasing report."
        )


def get_customer_report(start_date: date, end_date: date):
    """
    Customer purchasing activity and customer registrations
    within the selected date range.

    Sales value includes only sales with payment_status='Paid'
    and excludes cancelled sales.
    """

    try:
        sales_response = (
            admin_supabase.table("sales")
            .select(
                "id, customer_id, order_number, order_date, "
                "total_amount, payment_status, status"
            )
            .gte("order_date", start_date.isoformat())
            .lt(
                "order_date",
                (end_date + timedelta(days=1)).isoformat()
            )
            .eq("payment_status", "Paid")
            .neq("status", "Cancelled")
            .execute()
        )

        sales = sales_response.data or []

        customer_ids = list({
            sale.get("customer_id")
            for sale in sales
            if sale.get("customer_id") is not None
        })

        customers_by_id = {}

        if customer_ids:
            customers_response = (
                admin_supabase.table("customers")
                .select("id, full_name, email, created_at")
                .in_("id", customer_ids)
                .execute()
            )

            customers_by_id = {
                customer["id"]: customer
                for customer in (customers_response.data or [])
            }

        registrations_response = (
            admin_supabase.table("customers")
            .select("id", count="exact")
            .gte("created_at", start_date.isoformat())
            .lt(
                "created_at",
                (end_date + timedelta(days=1)).isoformat()
            )
            .execute()
        )

        new_customer_count = registrations_response.count or 0

        customer_summary = {}

        for sale in sales:
            customer_id = sale.get("customer_id")

            if customer_id is None:
                continue

            customer = customers_by_id.get(customer_id, {})
            amount = _to_decimal(sale.get("total_amount"))

            if customer_id not in customer_summary:
                customer_summary[customer_id] = {
                    "customer_id": customer_id,
                    "full_name": customer.get("full_name") or "Unknown Customer",
                    "email": customer.get("email") or "—",
                    "order_count": 0,
                    "total_spent": Decimal("0"),
                    "first_order_date": sale.get("order_date"),
                    "last_order_date": sale.get("order_date")
                }

            summary = customer_summary[customer_id]
            summary["order_count"] += 1
            summary["total_spent"] += amount

            order_date = sale.get("order_date")

            if order_date:
                if (
                    not summary["first_order_date"]
                    or order_date < summary["first_order_date"]
                ):
                    summary["first_order_date"] = order_date

                if (
                    not summary["last_order_date"]
                    or order_date > summary["last_order_date"]
                ):
                    summary["last_order_date"] = order_date

        customer_list = list(customer_summary.values())

        repeat_customers = [
            customer
            for customer in customer_list
            if customer["order_count"] >= 2
        ]

        top_customers = sorted(
            customer_list,
            key=lambda customer: customer["total_spent"],
            reverse=True
        )[:10]

        top_customers = [
            {
                **customer,
                "total_spent": float(customer["total_spent"])
            }
            for customer in top_customers
        ]

        total_spent = sum(
            (
                customer["total_spent"]
                for customer in customer_list
            ),
            Decimal("0")
        )

        total_orders = sum(
            customer["order_count"]
            for customer in customer_list
        )

        return {
            "period": {
                "start_date": start_date.isoformat(),
                "end_date": end_date.isoformat()
            },
            "summary": {
                "purchasing_customer_count": len(customer_list),
                "repeat_customer_count": len(repeat_customers),
                "new_customer_count": new_customer_count,
                "total_orders": total_orders,
                "total_customer_sales": float(total_spent),
                "average_orders_per_customer": (
                    round(total_orders / len(customer_list), 2)
                    if customer_list else 0
                ),
                "average_customer_spend": (
                    float(total_spent / len(customer_list))
                    if customer_list else 0
                )
            },
            "top_customers": top_customers,
            "data_note": (
                "Purchasing customer metrics include customers with "
                "at least one paid, non-cancelled sale in the selected "
                "period. New customers are based on customer registration "
                "dates, independently of purchasing activity. Sales value "
                "uses total_amount before subtracting refunds; fully "
                "refunded sales are excluded because their payment_status "
                "is Refunded. Partially refunded sales may still be included."
            )
        }

    except Exception:
        logger.exception("Customer report retrieval failed.")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve customer report."
        )    