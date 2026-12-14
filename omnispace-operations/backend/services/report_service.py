
import logging
from datetime import date, datetime, time, timedelta
from decimal import Decimal, ROUND_HALF_UP
from zoneinfo import ZoneInfo

from fastapi import HTTPException

from backend.supabase_client import admin_supabase


logger = logging.getLogger(__name__)
REPORT_TIMEZONE = ZoneInfo("Asia/Manila")
REPORT_PAGE_SIZE = 1000


def _local_day_start(value: date) -> datetime:
    return datetime.combine(value, time.min, tzinfo=REPORT_TIMEZONE)


def _fetch_all(query_factory, page_size: int = REPORT_PAGE_SIZE):
    """Fetch every row for a report query instead of silently stopping at 1,000."""
    rows = []
    offset = 0
    while True:
        response = query_factory().range(offset, offset + page_size - 1).execute()
        batch = response.data or []
        rows.extend(batch)
        if len(batch) < page_size:
            return rows
        offset += page_size


def _fetch_ids(table: str, columns: str, id_column: str, ids: list, batch_size: int = 500):
    rows = []
    for offset in range(0, len(ids), batch_size):
        batch = ids[offset:offset + batch_size]
        rows.extend(_fetch_all(
            lambda: admin_supabase.table(table)
            .select(columns)
            .in_(id_column, batch)
            .order(id_column)
        ))
    return rows


def _local_report_date(value):
    if not value:
        return None
    if isinstance(value, datetime):
        timestamp = value
    else:
        timestamp = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if timestamp.tzinfo is None:
        timestamp = timestamp.replace(tzinfo=REPORT_TIMEZONE)
    return timestamp.astimezone(REPORT_TIMEZONE).date()


def _fetch_date_range(table: str, date_column: str, start_date: date, end_date: date):
    """Retrieve timestamp records for inclusive Manila calendar dates."""
    try:
        start_at = _local_day_start(start_date).isoformat()
        end_exclusive = _local_day_start(end_date + timedelta(days=1)).isoformat()
        return _fetch_all(
            lambda: admin_supabase.table(table)
            .select("*")
            .gte(date_column, start_at)
            .lt(date_column, end_exclusive)
            .order(date_column)
            .order("id")
        )

    except Exception:
        logger.exception("Report data retrieval failed: %s", table)
        raise HTTPException(
            status_code=500,
            detail=f"Unable to retrieve {table} report data."
        )


def _to_decimal(value) -> Decimal:
    return Decimal(str(value or 0))


def _money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)



def _sale_rows_for_period(start_date: date, end_date: date):
    rows = _fetch_date_range("sales", "order_date", start_date, end_date)
    return [
        sale for sale in rows
        if sale.get("payment_status") in ("Paid", "Refunded")
        and sale.get("status") != "Cancelled"
    ]


def _sales_period_summary(start_date: date, end_date: date):
    sales = _sale_rows_for_period(start_date, end_date)
    sale_ids = [sale["id"] for sale in sales]
    payments = _fetch_ids(
        "payment_transactions",
        "id, sale_id, payment_method, amount, status",
        "sale_id",
        sale_ids,
    )
    payment_ids = [payment["id"] for payment in payments]
    refunds_in_period = _fetch_date_range(
        "refund_transactions", "processed_at", start_date, end_date
    )
    refunds_for_orders = _fetch_ids(
        "refund_transactions",
        "id, payment_transaction_id, return_id, cancellation_id, amount, status, processed_at",
        "payment_transaction_id",
        payment_ids,
    )
    payment_to_sale = {payment["id"]: payment["sale_id"] for payment in payments}
    processed_refund_payment_ids = list({
        row["payment_transaction_id"] for row in refunds_in_period
        if row.get("status") == "Successful" and row.get("payment_transaction_id") is not None
    })
    processed_refund_payments = _fetch_ids(
        "payment_transactions", "id, sale_id", "id", processed_refund_payment_ids
    )
    sale_items = _fetch_ids(
        "sale_items", "id, sale_id, quantity, subtotal, discount_amount",
        "sale_id", [sale["id"] for sale in sales],
    )
    item_ids = [item["id"] for item in sale_items]
    returned_value_by_sale = {}
    returned_units_by_sale = {}
    if item_ids:
        return_items = _fetch_ids(
            "return_items", "id, return_id, sale_item_id, quantity",
            "sale_item_id", item_ids,
        )
        return_ids = list({row["return_id"] for row in return_items})
        return_rows = _fetch_ids("returns", "id, status", "id", return_ids)
        completed_ids = {row["id"] for row in return_rows if row.get("status") == "Completed"}
        item_by_id = {item["id"]: item for item in sale_items}
        sale_by_item_id = {item["id"]: item["sale_id"] for item in sale_items}
        return_qty_by_item = {}
        for returned in return_items:
            if returned["return_id"] in completed_ids:
                return_qty_by_item[returned["sale_item_id"]] = (
                    return_qty_by_item.get(returned["sale_item_id"], 0)
                    + int(returned.get("quantity") or 0)
                )
        for item_id, returned_qty in return_qty_by_item.items():
            item = item_by_id[item_id]
            quantity = max(int(item.get("quantity") or 0), 1)
            returned_qty = min(returned_qty, quantity)
            returned_value = _money(
                (_to_decimal(item.get("subtotal")) - _to_decimal(item.get("discount_amount")))
                * returned_qty / quantity
            )
            sale_id = sale_by_item_id[item_id]
            returned_value_by_sale[sale_id] = returned_value_by_sale.get(sale_id, Decimal("0")) + returned_value
            returned_units_by_sale[sale_id] = returned_units_by_sale.get(sale_id, 0) + returned_qty
    line_discount_by_sale = {}
    for line in sale_items:
        line_discount_by_sale[line["sale_id"]] = (
            line_discount_by_sale.get(line["sale_id"], Decimal("0"))
            + _to_decimal(line.get("discount_amount"))
        )
    discount_allocation_complete = {
        sale["id"]: line_discount_by_sale.get(sale["id"], Decimal("0")) == _to_decimal(sale.get("discount"))
        for sale in sales
    }
    return_adjustment_complete = all(
        not returned_value_by_sale.get(sale["id"], Decimal("0"))
        or discount_allocation_complete.get(sale["id"], False)
        for sale in sales
    )
    sales_by_channel_before_returns = {}
    sales_by_payment_method = {}
    for sale in sales:
        channel = sale.get("sales_channel") or "Unspecified"
        if channel == "Walk-in":
            channel = "Physical Store"
        net_amount = _to_decimal(sale.get("subtotal")) - _to_decimal(sale.get("discount"))
        sales_by_channel_before_returns[channel] = sales_by_channel_before_returns.get(channel, Decimal("0")) + net_amount
    for payment in payments:
        if payment.get("status") == "Successful":
            method = payment.get("payment_method") or "Unspecified"
            sales_by_payment_method[method] = sales_by_payment_method.get(
                method, Decimal("0")
            ) + _to_decimal(payment.get("amount"))

    redemptions = _fetch_ids(
        "discount_redemptions", "id, discount_code_id, sale_id, status",
        "sale_id", sale_ids,
    )
    redeemed_rows = [row for row in redemptions if row.get("status") == "Redeemed"]
    code_ids = list({row["discount_code_id"] for row in redeemed_rows})
    codes = _fetch_ids("discount_codes", "id, code, name", "id", code_ids)
    code_labels = {row["id"]: row.get("code") or row.get("name") or "Unknown code" for row in codes}
    sale_discounts = {sale["id"]: _to_decimal(sale.get("discount")) for sale in sales}
    discounts_by_code = {}
    seen_code_sales = set()
    for redemption in redeemed_rows:
        key = (redemption["discount_code_id"], redemption["sale_id"])
        if key in seen_code_sales:
            continue
        seen_code_sales.add(key)
        code_label = code_labels.get(redemption["discount_code_id"], "Unknown code")
        discounts_by_code[code_label] = discounts_by_code.get(code_label, Decimal("0")) + sale_discounts.get(redemption["sale_id"], Decimal("0"))

    def successful_total(rows):
        return sum(
            (_to_decimal(row.get("amount")) for row in rows
             if row.get("status") == "Successful"),
            Decimal("0"),
        )

    merchandise_subtotal = sum(
        (_to_decimal(sale.get("subtotal")) for sale in sales), Decimal("0")
    )
    discounts = sum(
        (_to_decimal(sale.get("discount")) for sale in sales), Decimal("0")
    )
    completed_return_merchandise_value = sum(returned_value_by_sale.values(), Decimal("0"))
    order_total_including_tax_delivery = sum(
        (_to_decimal(sale.get("total_amount")) for sale in sales), Decimal("0")
    )
    successful_payments_collected = successful_total(payments)
    return {
        "sales": sales,
        "payments": payments,
        "refunds_in_period": refunds_in_period,
        "returned_value_by_sale": returned_value_by_sale,
        "transaction_count": len(sales),
        "merchandise_subtotal": merchandise_subtotal,
        "discounts": discounts,
        "net_merchandise_sales": (merchandise_subtotal - discounts - completed_return_merchandise_value) if return_adjustment_complete else None,
        "return_adjustment_complete": return_adjustment_complete,
        "completed_return_merchandise_value": completed_return_merchandise_value,
        "completed_return_units": sum(returned_units_by_sale.values()),
        "tax_collected": sum((_to_decimal(sale.get("tax_amount")) for sale in sales), Decimal("0")),
        "delivery_fees": sum((_to_decimal(sale.get("delivery_fee")) for sale in sales), Decimal("0")),
        "order_total_including_tax_delivery": order_total_including_tax_delivery,
        "successful_payments_collected": successful_payments_collected,
        "successful_refunds_processed": successful_total(refunds_in_period),
        "refunds_for_selected_orders": successful_total(refunds_for_orders),
        "net_collections_by_order_cohort": successful_payments_collected - successful_total(refunds_for_orders),
        "refund_sale_count": len({
            payment["sale_id"] for payment in processed_refund_payments
        }),
        "sales_by_channel_before_returns": sales_by_channel_before_returns,
        "sales_by_payment_method": sales_by_payment_method,
        "discounts_by_code": discounts_by_code,
    }


def get_sales_report(start_date: date, end_date: date):
    current = _sales_period_summary(start_date, end_date)
    period_days = (end_date - start_date).days + 1
    comparison_end = start_date - timedelta(days=1)
    comparison_start = comparison_end - timedelta(days=period_days - 1)
    comparison = _sales_period_summary(comparison_start, comparison_end)

    daily_totals = {
        start_date + timedelta(days=offset): {
            "date": (start_date + timedelta(days=offset)).isoformat(),
            "merchandise_sales_before_returns": Decimal("0"),
            "successful_refunds": Decimal("0"),
        }
        for offset in range(period_days)
    }
    for sale in current["sales"]:
        sale_day = _local_report_date(sale.get("order_date"))
        if sale_day in daily_totals:
            daily_totals[sale_day]["merchandise_sales_before_returns"] += (
                _to_decimal(sale.get("subtotal")) - _to_decimal(sale.get("discount"))
            )
    for refund in current["refunds_in_period"]:
        refund_day = _local_report_date(refund.get("processed_at"))
        if refund.get("status") == "Successful" and refund_day in daily_totals:
            daily_totals[refund_day]["successful_refunds"] += _to_decimal(refund.get("amount"))

    return {
        "period": {"start_date": start_date.isoformat(), "end_date": end_date.isoformat()},
        "transaction_count": current["transaction_count"],
        "merchandise_subtotal": float(current["merchandise_subtotal"]),
        "discounts": float(current["discounts"]),
        "completed_return_merchandise_value": float(current["completed_return_merchandise_value"]) if current["return_adjustment_complete"] else None,
        "completed_return_units": current["completed_return_units"],
        "net_merchandise_sales": float(current["net_merchandise_sales"]) if current["net_merchandise_sales"] is not None else None,
        "return_adjustment_complete": current["return_adjustment_complete"],
        "tax_collected": float(current["tax_collected"]),
        "delivery_fees": float(current["delivery_fees"]),
        "order_total_including_tax_delivery": float(current["order_total_including_tax_delivery"]),
        "successful_payments_collected": float(current["successful_payments_collected"]),
        "successful_refunds_processed": float(current["successful_refunds_processed"]),
        "refunds_for_selected_orders": float(current["refunds_for_selected_orders"]),
        "net_collections_by_order_cohort": float(current["net_collections_by_order_cohort"]),
        "refund_sale_count": current["refund_sale_count"],
        "comparison": {
            "start_date": comparison_start.isoformat(),
            "end_date": comparison_end.isoformat(),
            "transaction_count": comparison["transaction_count"],
            "net_merchandise_sales": float(comparison["net_merchandise_sales"]) if comparison["net_merchandise_sales"] is not None else None,
            "successful_payments_collected": float(comparison["successful_payments_collected"]),
        },
        "sales_by_channel_before_returns": {key: float(value) for key, value in current["sales_by_channel_before_returns"].items()},
        "sales_by_payment_method": {key: float(value) for key, value in current["sales_by_payment_method"].items()},
        "discounts_by_code": {key: float(value) for key, value in current["discounts_by_code"].items()},
        "sales_by_day": [
            {"date": row["date"], "merchandise_sales_before_returns": float(row["merchandise_sales_before_returns"]),
             "successful_refunds": float(row["successful_refunds"])}
            for row in daily_totals.values()
        ],
        "timezone": "Asia/Manila",
        "data_note": (
            "Net merchandise sales are subtotal less order discount and completed returned item value; they are withheld if line discounts cannot reliably value completed returns. "
            "Sales by channel and the daily sales trend are shown before return adjustments; completed returns are shown separately. Tax and delivery fees are separate. "
            "The comparison is the immediately preceding period of equal length. Refunds processed "
            "in the selected period are separate from refunds linked to orders placed in this period. "
            "Completed returns are assigned to their original order dates, so older order cohorts can change as returns complete. "
            "Refund records do not separately identify refunded tax or delivery amounts."
        ),
    }


def get_product_performance_report(start_date: date, end_date: date):
    """Product sales and FIFO cost coverage for paid order cohorts."""
    try:
        sales = _sale_rows_for_period(start_date, end_date)
        sale_by_id = {sale["id"]: sale for sale in sales}
        sale_items = _fetch_ids(
            "sale_items", "id, sale_id, variant_id, quantity, subtotal, discount_amount",
            "sale_id", list(sale_by_id),
        )
        line_discounts_by_sale = {}
        for line in sale_items:
            line_discounts_by_sale[line["sale_id"]] = (
                line_discounts_by_sale.get(line["sale_id"], Decimal("0"))
                + _to_decimal(line.get("discount_amount"))
            )
        discount_allocation_complete = {
            sale_id: line_discounts_by_sale.get(sale_id, Decimal("0")) == _to_decimal(sale.get("discount"))
            for sale_id, sale in sale_by_id.items()
        }
        item_ids = [item["id"] for item in sale_items]
        variant_ids = list({item["variant_id"] for item in sale_items})
        variants = _fetch_ids(
            "product_variants", "id, sku, product_id", "id", variant_ids
        )
        variant_by_id = {variant["id"]: variant for variant in variants}
        product_ids = list({v["product_id"] for v in variants if v.get("product_id")})
        products = _fetch_ids(
            "products", "id, name, brand_id, department_id", "id", product_ids
        )
        product_by_id = {product["id"]: product for product in products}
        brand_ids = list({p["brand_id"] for p in products if p.get("brand_id")})
        department_ids = list({p["department_id"] for p in products if p.get("department_id")})
        brands = _fetch_ids("brands", "id, name", "id", brand_ids)
        departments = _fetch_ids("departments", "id, name", "id", department_ids)
        brand_names = {row["id"]: row["name"] for row in brands}
        department_names = {row["id"]: row["name"] for row in departments}

        returned_quantities = {}
        restored_cost_by_return_item = {}
        if item_ids:
            return_items = _fetch_ids(
                "return_items", "id, return_id, sale_item_id, quantity",
                "sale_item_id", item_ids,
            )
            return_ids = list({row["return_id"] for row in return_items})
            returns = _fetch_ids(
                "returns", "id, status", "id", return_ids
            )
            completed_return_ids = {
                row["id"] for row in returns if row.get("status") == "Completed"
            }
            completed_return_items = [
                row for row in return_items if row["return_id"] in completed_return_ids
            ]
            for row in completed_return_items:
                returned_quantities[row["sale_item_id"]] = (
                    returned_quantities.get(row["sale_item_id"], 0)
                    + int(row.get("quantity") or 0)
                )
            completed_return_item_ids = [row["id"] for row in completed_return_items]
            if completed_return_item_ids:
                restorations = _fetch_ids(
                    "return_item_cost_layer_restorations",
                    "id, return_item_id, sale_item_cost_layer_id, quantity",
                    "return_item_id", completed_return_item_ids,
                )
                layer_ids = list({r["sale_item_cost_layer_id"] for r in restorations})
                layers_for_restorations = _fetch_ids(
                    "sale_item_cost_layers", "id, unit_cost", "id", layer_ids
                )
                layer_costs = {row["id"]: _to_decimal(row["unit_cost"]) for row in layers_for_restorations}
                return_item_by_id = {row["id"]: row for row in completed_return_items}
                for restoration in restorations:
                    source = return_item_by_id.get(restoration["return_item_id"])
                    if source:
                        item_id = source["sale_item_id"]
                        restored_cost_by_return_item[item_id] = (
                            restored_cost_by_return_item.get(item_id, Decimal("0"))
                            + int(restoration.get("quantity") or 0)
                            * layer_costs.get(restoration["sale_item_cost_layer_id"], Decimal("0"))
                        )

        cost_layers = _fetch_ids(
            "sale_item_cost_layers", "id, sale_item_id, quantity, unit_cost",
            "sale_item_id", item_ids,
        )
        layers_by_item = {}
        for layer in cost_layers:
            layers_by_item.setdefault(layer["sale_item_id"], []).append(layer)

        products_summary = {}
        categories_summary = {}
        total_line_count = len(sale_items)
        fully_costed_lines = 0
        fully_discount_allocated_lines = 0
        net_merchandise_sales = Decimal("0")
        cogs = Decimal("0")
        net_units = 0

        for item in sale_items:
            variant = variant_by_id.get(item["variant_id"], {})
            product = product_by_id.get(variant.get("product_id"), {})
            if not product:
                continue
            quantity = int(item.get("quantity") or 0)
            returned = min(quantity, returned_quantities.get(item["id"], 0))
            sold_net = quantity - returned
            line_revenue = _money(
                (_to_decimal(item.get("subtotal")) - _to_decimal(item.get("discount_amount")))
                * sold_net / quantity
            )
            allocated = discount_allocation_complete.get(item["sale_id"], False)
            if allocated:
                fully_discount_allocated_lines += 1
            item_layers = layers_by_item.get(item["id"], [])
            covered_quantity = sum(int(layer.get("quantity") or 0) for layer in item_layers)
            is_fully_costed = covered_quantity >= quantity
            line_cost = sum(
                (int(layer.get("quantity") or 0) * _to_decimal(layer.get("unit_cost"))
                 for layer in item_layers),
                Decimal("0"),
            )
            restored_cost = min(line_cost, restored_cost_by_return_item.get(item["id"], Decimal("0")))
            item_cost = line_cost - restored_cost
            if is_fully_costed:
                fully_costed_lines += 1
                cogs += item_cost
            net_merchandise_sales += line_revenue
            net_units += sold_net

            brand_name = brand_names.get(product.get("brand_id")) or "Unbranded"
            department_name = department_names.get(product.get("department_id")) or "Unclassified"
            entry = products_summary.setdefault(product["id"], {
                "product_id": product["id"], "product_name": product.get("name") or "Unknown Product",
                "brand": brand_name, "department": department_name, "units_sold": 0,
                "units_returned": 0, "net_units_sold": 0, "net_merchandise_sales": Decimal("0"),
                "cogs": Decimal("0"), "cost_complete": True,
                "discount_complete": True,
            })
            entry["units_sold"] += quantity
            entry["units_returned"] += returned
            entry["net_units_sold"] += sold_net
            if allocated:
                entry["net_merchandise_sales"] += line_revenue
            entry["cogs"] += item_cost
            entry["cost_complete"] = entry["cost_complete"] and is_fully_costed
            entry["discount_complete"] = entry["discount_complete"] and allocated
            category = categories_summary.setdefault(department_name, {
                "department": department_name, "units_sold": 0, "units_returned": 0,
                "net_units_sold": 0, "net_merchandise_sales": Decimal("0"),
                "discount_complete": True,
            })
            category["units_sold"] += quantity
            category["units_returned"] += returned
            category["net_units_sold"] += sold_net
            category["discount_complete"] = category["discount_complete"] and allocated
            if allocated:
                category["net_merchandise_sales"] += line_revenue

        product_rows = []
        for row in products_summary.values():
            has_cost = row["cost_complete"]
            has_profit = has_cost and row["discount_complete"]
            product_rows.append({
                "product_id": row["product_id"],
                "product_name": row["product_name"],
                "brand": row["brand"],
                "department": row["department"],
                "units_sold": row["units_sold"],
                "units_returned": row["units_returned"],
                "net_units_sold": row["net_units_sold"],
                "net_merchandise_sales": float(row["net_merchandise_sales"]) if row["discount_complete"] else None,
                "cost_of_goods_sold": float(row["cogs"]) if has_cost else None,
                "gross_profit": float(row["net_merchandise_sales"] - row["cogs"]) if has_profit else None,
                "gross_margin_percent": (
                    float((row["net_merchandise_sales"] - row["cogs"]) / row["net_merchandise_sales"] * 100)
                    if has_profit and row["net_merchandise_sales"] > 0 else None
                ),
            })
        product_rows.sort(key=lambda row: row["net_merchandise_sales"] or 0, reverse=True)
        category_rows = [
            {
                "department": row["department"],
                "units_sold": row["units_sold"],
                "units_returned": row["units_returned"],
                "net_units_sold": row["net_units_sold"],
                "net_merchandise_sales": float(row["net_merchandise_sales"]) if row["discount_complete"] else None,
            }
            for row in categories_summary.values()
        ]
        category_rows.sort(key=lambda row: row["net_merchandise_sales"] or 0, reverse=True)
        complete_fifo_costs = total_line_count > 0 and fully_costed_lines == total_line_count
        complete_margin_inputs = complete_fifo_costs and fully_discount_allocated_lines == total_line_count
        gross_profit = net_merchandise_sales - cogs if complete_margin_inputs else None
        return {
            "period": {"start_date": start_date.isoformat(), "end_date": end_date.isoformat()},
            "summary": {
                "product_count": len(products_summary), "net_units_sold": net_units,
                "net_merchandise_sales": float(net_merchandise_sales) if fully_discount_allocated_lines == total_line_count else None,
                "costed_sale_lines": fully_costed_lines, "sale_line_count": total_line_count,
                "discount_allocated_lines": fully_discount_allocated_lines,
                "discount_allocation_coverage_percent": (round(fully_discount_allocated_lines / total_line_count * 100, 2) if total_line_count else None),
                "cost_coverage_percent": (round(fully_costed_lines / total_line_count * 100, 2) if total_line_count else None),
                "cost_of_goods_sold": float(cogs) if complete_fifo_costs else None,
                "gross_profit": float(gross_profit) if gross_profit is not None else None,
                "gross_margin_percent": (float(gross_profit / net_merchandise_sales * 100) if gross_profit is not None and net_merchandise_sales > 0 else None),
            },
            "by_product": product_rows,
            "by_department": category_rows,
            "data_note": (
                "Sales use paid or fully refunded order cohorts; merchandise revenue is line subtotal less allocated discount. "
                "Product revenue and margin are withheld where line discounts do not reconcile to the order discount. "
                "Completed returns reduce net units and merchandise revenue. FIFO cost is shown only for fully costed product lines; "
                "gross profit and margin are withheld unless all included sale lines have both discount and cost coverage. Restored FIFO cost is deducted "
                "only where a return cost-layer restoration was recorded."
            ),
        }
    except HTTPException:
        raise
    except Exception:
        logger.exception("Product performance report retrieval failed.")
        raise HTTPException(status_code=500, detail="Unable to retrieve product performance report.")


def get_returns_report(start_date: date, end_date: date):
    """Return reasons are summarized by request date; refunds by processing date."""
    try:
        returns = _fetch_date_range("returns", "return_date", start_date, end_date)
        return_ids = [row["id"] for row in returns]
        return_items = _fetch_ids(
            "return_items", "id, return_id, sale_item_id, quantity", "return_id", return_ids
        )
        refunds = _fetch_date_range("refund_transactions", "processed_at", start_date, end_date)
        return_refunds = [row for row in refunds if row.get("return_id") is not None]
        reason_summary = {}
        status_summary = {}
        for row in returns:
            status = row.get("status") or "Unspecified"
            status_summary[status] = status_summary.get(status, 0) + 1
            reason = row.get("return_reason") or "Uncategorized"
            summary = reason_summary.setdefault(reason, {"return_count": 0, "item_units": 0})
            summary["return_count"] += 1
        units_by_return = {}
        for item in return_items:
            units_by_return[item["return_id"]] = units_by_return.get(item["return_id"], 0) + int(item.get("quantity") or 0)
        for row in returns:
            reason = row.get("return_reason") or "Uncategorized"
            reason_summary[reason]["item_units"] += units_by_return.get(row["id"], 0)
        successful_refunds = [row for row in return_refunds if row.get("status") == "Successful"]
        return {
            "period": {"start_date": start_date.isoformat(), "end_date": end_date.isoformat()},
            "summary": {
                "return_requests": len(returns), "returned_item_units": sum(units_by_return.values()),
                "completed_returns": sum(1 for row in returns if row.get("status") == "Completed"),
                "refunds_processed": float(sum((_to_decimal(row.get("amount")) for row in successful_refunds), Decimal("0"))),
                "successful_refund_count": len(successful_refunds),
            },
            "by_reason": reason_summary,
            "by_status": status_summary,
            "recent_returns": [
                {"return_number": row.get("return_number"), "date": row.get("approved_at") or row.get("return_date"),
                 "status": row.get("status"), "reason": row.get("return_reason") or "Uncategorized",
                 "refund_amount": float(_to_decimal(row.get("refund_amount")))}
                for row in sorted(returns, key=lambda row: row.get("approved_at") or row.get("return_date") or "", reverse=True)[:20]
            ],
            "data_note": "Return counts and reasons use return request date. Refund totals use successful return refunds processed in the selected period. Free-text notes and uncategorized legacy reasons are not exposed.",
        }
    except HTTPException:
        raise
    except Exception:
        logger.exception("Returns report retrieval failed.")
        raise HTTPException(status_code=500, detail="Unable to retrieve returns report.")
def get_inventory_report(start_date: date, end_date: date):
    """
    Current inventory snapshot plus movement activity
    recorded within the selected date range.
    """

    try:
        stock = _fetch_all(
            lambda: admin_supabase.table("inventory_stock")
            .select(
                "variant_id, location_id, quantity_on_hand, "
                "quantity_reserved, updated_at, "
                "inventory_locations(name), "
                "product_variants(sku, products(name))"
            )
            .order("location_id")
            .order("variant_id")
        )

        movement_start = _local_day_start(start_date).isoformat()
        movement_end = _local_day_start(end_date + timedelta(days=1)).isoformat()
        movements = _fetch_all(
            lambda: admin_supabase.table("inventory_movements")
            .select(
                "id, variant_id, location_id, movement_type, "
                "quantity_change, notes, created_at, "
                "inventory_locations(name), "
                "product_variants(sku, products(name))"
            )
            .gte("created_at", movement_start)
            .lt("created_at", movement_end)
            .order("created_at", desc=True)
            .order("id", desc=True)
        )

        total_on_hand = 0
        total_reserved = 0
        low_stock_items = []
        out_of_stock_count = 0
        report_days = max((end_date - start_date).days + 1, 1)
        sales_by_stock_record = {}
        for movement in movements:
            if movement.get("movement_type") != "Sale":
                continue
            key = (movement.get("variant_id"), movement.get("location_id"))
            sales_by_stock_record[key] = sales_by_stock_record.get(key, 0) + abs(
                min(int(movement.get("quantity_change") or 0), 0)
            )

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
                sold = sales_by_stock_record.get((item.get("variant_id"), item.get("location_id")), 0)
                average_daily = sold / report_days

                low_stock_items.append({
                    "variant_id": item.get("variant_id"),
                    "location_id": item.get("location_id"),
                    "product_name": product.get("name") or "Unknown Product",
                    "sku": variant.get("sku") or "—",
                    "location_name": location.get("name") or "Unknown Location",
                    "quantity_on_hand": on_hand,
                    "quantity_reserved": reserved,
                    "quantity_available": available,
                    "units_sold_in_period": sold,
                    "average_units_sold_per_day": round(average_daily, 2),
                    "days_of_stock_remaining": round(available / average_daily, 1) if average_daily > 0 else None,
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
                "Movement totals and sales velocity use records created "
                "within the selected date range. Days of stock remaining "
                "is a simple recent-usage indicator, not a purchase recommendation. "
                "The five-unit low-stock threshold is a shared default, not a SKU-specific reorder point."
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
        purchases = _fetch_all(
            lambda: admin_supabase.table("purchases")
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
            .order("id", desc=True)
        )
        purchase_ids = [item["id"] for item in purchases]
        suppliers = _fetch_ids(
            "suppliers", "id, name", "id",
            list({item["supplier_id"] for item in purchases if item.get("supplier_id")}),
        )
        supplier_names = {item["id"]: item.get("name") or "Unknown Supplier" for item in suppliers}

        purchase_items = _fetch_ids(
            "purchase_items",
            "id, purchase_id, variant_id, quantity, unit_cost, received_quantity",
            "purchase_id",
            purchase_ids,
        )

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

            if status not in ("Draft", "Cancelled"):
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

        supplier_summary = {}
        for order in order_details:
            if order["status"] in ("Draft", "Cancelled"):
                continue
            supplier_id = order.get("supplier_id")
            supplier = supplier_summary.setdefault(supplier_id, {
                "supplier_id": supplier_id,
                "supplier_name": supplier_names.get(supplier_id, "Unknown Supplier"),
                "purchase_count": 0, "ordered_units": 0, "received_units": 0,
                "ordered_cost": Decimal("0"), "received_cost": Decimal("0"),
            })
            supplier["purchase_count"] += 1
            supplier["ordered_units"] += order["ordered_units"]
            supplier["received_units"] += order["received_units"]
            supplier["ordered_cost"] += _to_decimal(order["ordered_cost"])
            supplier["received_cost"] += _to_decimal(order["received_cost"])
        supplier_rows = []
        for supplier in supplier_summary.values():
            ordered = supplier["ordered_units"]
            supplier_rows.append({
                **supplier,
                "ordered_cost": float(supplier["ordered_cost"]),
                "received_cost": float(supplier["received_cost"]),
                "unit_fill_rate_percent": round(supplier["received_units"] / ordered * 100, 2) if ordered else None,
            })
        supplier_rows.sort(key=lambda row: row["ordered_cost"], reverse=True)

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
            "by_supplier": supplier_rows,
            "purchase_orders": order_details,
            "data_note": (
                "Ordered cost is calculated from purchase item "
                "quantity multiplied by unit cost. Received cost "
                "uses received_quantity multiplied by unit cost. "
                "Summary commitments exclude Draft and Cancelled orders; the status table still shows them. "
                "These figures represent purchase order activity, not a valuation of current inventory. "
                "Supplier fill rate compares received units with ordered units and is not an on-time measure."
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
        start_at = _local_day_start(start_date).isoformat()
        end_exclusive = _local_day_start(end_date + timedelta(days=1)).isoformat()
        sales = _fetch_all(
            lambda: admin_supabase.table("sales")
            .select(
                "id, customer_id, order_number, order_date, "
                "subtotal, discount, total_amount, payment_status, status"
            )
            .gte("order_date", start_at)
            .lt("order_date", end_exclusive)
            .eq("payment_status", "Paid")
            .neq("status", "Cancelled")
            .order("order_date")
            .order("id")
        )

        customer_ids = list({
            sale.get("customer_id")
            for sale in sales
            if sale.get("customer_id") is not None
        })

        customers_by_id = {
            customer["id"]: customer
            for customer in _fetch_ids(
                "customers", "id, full_name, email, created_at", "id", customer_ids
            )
        }

        registrations_response = (
            admin_supabase.table("customers")
            .select("id", count="exact")
            .gte("created_at", start_at)
            .lt("created_at", end_exclusive)
            .execute()
        )

        new_customer_count = registrations_response.count or 0

        customer_summary = {}

        for sale in sales:
            customer_id = sale.get("customer_id")

            if customer_id is None:
                continue

            customer = customers_by_id.get(customer_id, {})
            amount = _to_decimal(sale.get("subtotal")) - _to_decimal(sale.get("discount"))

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
                "uses merchandise subtotal less order discount and excludes tax and delivery. "
                "Repeat customers means customers with multiple paid orders within this selected period; fully "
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
