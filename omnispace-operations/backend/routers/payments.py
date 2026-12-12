from pydantic import BaseModel

from backend.permissions import require_permission
from backend.services.payment_service import (
    record_offline_payment_collection,
)

from fastapi import APIRouter, Depends, HTTPException, status

from backend.auth import get_current_user
from backend.user_service import identify_user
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
    current_user = identify_user(auth_user)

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
