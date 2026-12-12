
from supabase import Client
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase


def confirm_online_payment(
    payment_transaction_id: int,
    reference_number: str | None = None,
):
    try:
        response = admin_supabase.rpc(
            "confirm_online_payment",
            {
                "p_payment_transaction_id": payment_transaction_id,
                "p_reference_number": reference_number,
            },
        ).execute()

        return {
            "message": "Payment confirmed successfully.",
            "confirmed": response.data,
        }

    except APIError as error:
        raise ValueError(str(error)) from error

    except Exception as error:
        raise RuntimeError("Unable to confirm online payment.") from error


def fail_online_payment(payment_transaction_id: int):
    try:
        response = admin_supabase.rpc(
            "fail_online_payment",
            {
                "p_payment_transaction_id": payment_transaction_id,
            },
        ).execute()

        return {
            "message": "Payment marked as failed.",
            "processed": response.data,
        }

    except APIError as error:
        raise ValueError(str(error)) from error

    except Exception as error:
        raise RuntimeError("Unable to process failed payment.") from error


def expire_online_payment(payment_transaction_id: int):
    try:
        response = admin_supabase.rpc(
            "expire_online_payment",
            {
                "p_payment_transaction_id": payment_transaction_id,
            },
        ).execute()

        return {
            "message": "Payment expiration processed.",
            "processed": response.data,
        }

    except APIError as error:
        raise ValueError(str(error)) from error

    except Exception as error:
        raise RuntimeError("Unable to expire online payment.") from error


def process_expired_online_payments(limit: int = 100):
    try:
        response = admin_supabase.rpc(
            "process_expired_online_payments",
            {
                "p_limit": limit,
            },
        ).execute()

        return {
            "message": "Expired payments processed.",
            "processed_count": response.data,
        }

    except APIError as error:
        raise ValueError(str(error)) from error

    except Exception as error:
        raise RuntimeError("Unable to process expired payments.") from error




def record_offline_payment_collection(
    payment_transaction_id: int,
    staff_id: int,
    reference_number: str | None = None,
):
    try:
        response = admin_supabase.rpc(
            "record_offline_payment_collection",
            {
                "p_payment_transaction_id": payment_transaction_id,
                "p_recorded_by": staff_id,
                "p_reference_number": reference_number,
            },
        ).execute()

        return {
            "message": "Offline payment collection recorded successfully.",
            "collected": response.data,
        }

    except APIError as error:
        raise ValueError(str(error)) from error

    except Exception as error:
        raise RuntimeError(
            "Unable to record offline payment collection."
        ) from error
