
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query

from backend.permissions import require_permission
from backend.services.report_service import (
    get_sales_report,
    get_inventory_report,
    get_purchasing_report,
    get_customer_report,
    get_product_performance_report,
    get_returns_report,
)


router = APIRouter(
    prefix="/reports",
    tags=["Reports & Analytics"]
)


@router.get(
    "/sales",
    dependencies=[Depends(require_permission("reports.sales.view"))]
)
def sales_report(
    start_date: date = Query(...),
    end_date: date = Query(...)
):
    if start_date > end_date:
        raise HTTPException(
            status_code=400,
            detail="Start date cannot be later than end date."
        )

    return get_sales_report(start_date, end_date)



@router.get(
    "/inventory",
    dependencies=[
        Depends(require_permission("reports.inventory.view"))
    ]
)
def inventory_report(
    start_date: date = Query(...),
    end_date: date = Query(...)
):
    if start_date > end_date:
        raise HTTPException(
            status_code=400,
            detail="Start date cannot be later than end date."
        )

    return get_inventory_report(start_date, end_date)


@router.get("/purchasing")
def purchasing_report(
    start_date: date,
    end_date: date,
    current_user=Depends(
        require_permission("reports.purchases.view")
    )
):
    if start_date > end_date:
        raise HTTPException(
            status_code=400,
            detail="Start date cannot be later than end date."
        )

    return get_purchasing_report(start_date, end_date)


@router.get("/customers")
def customer_report(
    start_date: date,
    end_date: date,
    current_user=Depends(
        require_permission("reports.customers.view")
    )
):
    if start_date > end_date:
        raise HTTPException(
            status_code=400,
            detail="Start date cannot be later than end date."
        )

    return get_customer_report(start_date, end_date)


@router.get("/products")
def product_performance_report(
    start_date: date,
    end_date: date,
    current_user=Depends(require_permission("reports.sales.view")),
):
    if start_date > end_date:
        raise HTTPException(status_code=400, detail="Start date cannot be later than end date.")
    return get_product_performance_report(start_date, end_date)


@router.get("/returns")
def returns_report(
    start_date: date,
    end_date: date,
    current_user=Depends(require_permission("reports.sales.view")),
):
    if start_date > end_date:
        raise HTTPException(status_code=400, detail="Start date cannot be later than end date.")
    return get_returns_report(start_date, end_date)
