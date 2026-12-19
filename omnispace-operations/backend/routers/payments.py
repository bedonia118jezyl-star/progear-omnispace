from pydantic import BaseModel

from backend.permissions import require_permission
from backend.services.payment_service import (
    record_offline_payment_collection,
)

from fastapi import APIRouter, Depends, HTTPException, status

from backend.auth import get_current_user
from backend.user_service import identify_customer
from backend.supabase_client import admin_supabase
from backend.services.payment_service import (
    confirm_online_payment,
    fail_online_payment,
)


router = APIRouter(
    prefix="/payments",
    tags=["Payments"]
)

class OfflinePaymentCollectionRequest(BaseModel):
    reference_number: str | None = None

def get_customer_payment(payment_transaction_id: int, auth_user):
    current_user = identify_customer(auth_user)

    if current_user["account_type"] != "customer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only customer accounts can simulate online payments."
        )

    customer_id = current_user["customer_id"]

    payment_response = (
        admin_supabase
        .table("payment_transactions")
        .select(
            "id, sale_id, payment_method, amount, status, "
            "reference_number, expires_at, paid_at, created_at"
        )
        .eq("id", payment_transaction_id)
        .maybe_single()
        .execute()
    )

    payment = payment_response.data

    if not payment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Payment transaction not found."
        )

    sale_response = (
        admin_supabase
        .table("sales")
        .select("id, customer_id, sales_channel")
        .eq("id", payment["sale_id"])
        .maybe_single()
        .execute()
    )

    sale = sale_response.data

    if (
        not sale
        or sale["customer_id"] != customer_id
        or sale["sales_channel"] != "Online"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot access this payment transaction."
        )

    return payment



@router.get("/staff/transactions")
def list_staff_payment_transactions(
    limit: int = 100,
    staff=Depends(require_permission("payments.collect"))
):
    """Staff payment ledger with its related order and refund totals."""
    if limit < 1 or limit > 500:
        raise HTTPException(status_code=400, detail="Limit must be between 1 and 500.")

    try:
        payments_response = (
            admin_supabase.table("payment_transactions")
            .select(
                "id, sale_id, payment_method, provider, amount, status, "
                "reference_number, expires_at, paid_at, recorded_by, created_at"
            )
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
        )
        payments = payments_response.data or []
        sale_ids = list({p["sale_id"] for p in payments})

        sales = {}
        if sale_ids:
            sales_response = (
                admin_supabase.table("sales")
                .select(
                    "id, order_number, customer_id, sales_channel, status, "
                    "payment_status, total_amount, created_at"
                )
                .in_("id", sale_ids)
                .execute()
            )
            sales = {s["id"]: s for s in (sales_response.data or [])}

        refund_totals = {}
        if sale_ids:
            return_response = (
                admin_supabase.table("returns")
                .select("id, sale_id")
                .in_("sale_id", sale_ids)
                .execute()
            )
            return_rows = return_response.data or []
            return_ids = [r["id"] for r in return_rows]
            if return_ids:
                refunds_response = (
                    admin_supabase.table("refund_transactions")
                    .select("return_id, amount, status")
                    .in_("return_id", return_ids)
                    .eq("status", "Successful")
                    .execute()
                )
                sale_by_return = {r["id"]: r["sale_id"] for r in return_rows}
                for refund in (refunds_response.data or []):
                    sid = sale_by_return.get(refund["return_id"])
                    if sid is not None:
                        refund_totals[sid] = round(
                            refund_totals.get(sid, 0) + float(refund["amount"]), 2
                        )

        rows = []
        for payment in payments:
            sale = sales.get(payment["sale_id"], {})
            rows.append({
                **payment,
                "order": sale,
                "refunded_amount": refund_totals.get(payment["sale_id"], 0),
            })

        return {"count": len(rows), "transactions": rows}

    except Exception:
        import logging
        logging.getLogger(__name__).exception("Unable to retrieve staff payment ledger.")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve payment transactions."
        )


@router.post("/{payment_transaction_id}/simulate-success")
def simulate_payment_success(
    payment_transaction_id: int,
    auth_user=Depends(get_current_user)
):
    payment = get_customer_payment(payment_transaction_id, auth_user)

    if payment["payment_method"] in ("COD", "Cash"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This payment method is handled offline and cannot be simulated as an online payment."
        )

    try:
        result = confirm_online_payment(payment_transaction_id)

        return {
            **result,
            "simulation": True,
            "notice": "This is a simulated payment. No real money was transferred."
        }

    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(error)
        )

    except RuntimeError:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to simulate successful payment."
        )


@router.post("/{payment_transaction_id}/simulate-failure")
def simulate_payment_failure(
    payment_transaction_id: int,
    auth_user=Depends(get_current_user)
):
    payment = get_customer_payment(payment_transaction_id, auth_user)

    if payment["payment_method"] in ("COD", "Cash"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This payment method is handled offline and cannot be simulated as an online payment."
        )

    try:
        result = fail_online_payment(payment_transaction_id)

        return {
            **result,
            "simulation": True,
            "notice": "This is a simulated payment failure. No real payment was attempted."
        }

    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(error)
        )

    except RuntimeError:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to simulate failed payment."
        )




@router.get("/{payment_transaction_id}")
def get_payment_status(
    payment_transaction_id: int,
    auth_user=Depends(get_current_user)
):
    payment = get_customer_payment(
        payment_transaction_id,
        auth_user
    )

    try:
        sale_response = (
            admin_supabase
            .table("sales")
            .select(
                "id, order_number, status, payment_status, "
                "total_amount, fulfillment_method"
            )
            .eq("id", payment["sale_id"])
            .maybe_single()
            .execute()
        )

        sale = sale_response.data

        if not sale:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Associated order not found."
            )

        return {
            "payment": {
                "id": payment["id"],
                "payment_method": payment["payment_method"],
                "amount": payment["amount"],
                "status": payment["status"],
                "reference_number": payment["reference_number"],
                "expires_at": payment["expires_at"],
                "paid_at": payment["paid_at"],
                "created_at": payment["created_at"],
                "simulation": True
            },
            "order": {
                "id": sale["id"],
                "order_number": sale["order_number"],
                "status": sale["status"],
                "payment_status": sale["payment_status"],
                "total_amount": sale["total_amount"],
                "fulfillment_method": sale["fulfillment_method"]
            }
        }

    except HTTPException:
        raise

    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to retrieve payment status."
        )




@router.post("/{payment_transaction_id}/collect")
def collect_offline_payment(
    payment_transaction_id: int,
    request: OfflinePaymentCollectionRequest,
    staff=Depends(require_permission("payments.collect"))
):
    try:
        result = record_offline_payment_collection(
            payment_transaction_id=payment_transaction_id,
            staff_id=staff["staff_id"],
            reference_number=request.reference_number,
        )

        return result

    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(error)
        )

    except RuntimeError:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to record offline payment collection."
        )
