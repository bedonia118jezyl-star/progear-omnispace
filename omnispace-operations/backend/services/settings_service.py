import logging
from datetime import datetime, timezone
from decimal import Decimal

from fastapi import HTTPException

from backend.schemas.settings import BusinessSettingsUpdate
from backend.supabase_client import admin_supabase


logger = logging.getLogger(__name__)

SETTINGS_FIELDS = (
    "id, currency_code, delivery_fee, tax_rate, is_active, updated_at"
)


def get_business_settings():
    try:
        response = (
            admin_supabase.table("business_settings")
            .select(SETTINGS_FIELDS)
            .eq("is_active", True)
            .maybe_single()
            .execute()
        )
        # PostgREST may return None when maybe_single() finds no active row.
        # Treat that as an unconfigured business, not a failed request.
        return response.data if response is not None else None
    except Exception:
        logger.exception("Business settings could not be retrieved.")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve business settings.",
        )


def save_business_settings(settings: BusinessSettingsUpdate):
    values = {
        "currency_code": settings.currency_code,
        "delivery_fee": str(settings.delivery_fee.quantize(Decimal("0.01"))),
        "tax_rate": str(settings.tax_rate.quantize(Decimal("0.0001"))),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    try:
        current = (
            admin_supabase.table("business_settings")
            .select("id")
            .eq("is_active", True)
            .maybe_single()
            .execute()
        ).data

        if current:
            response = (
                admin_supabase.table("business_settings")
                .update(values)
                .eq("id", current["id"])
                .eq("is_active", True)
                .select(SETTINGS_FIELDS)
                .single()
                .execute()
            )
        else:
            response = (
                admin_supabase.table("business_settings")
                .insert({**values, "is_active": True})
                .select(SETTINGS_FIELDS)
                .single()
                .execute()
            )

        return response.data
    except Exception as error:
        logger.exception("Business settings could not be saved.")
        if "idx_business_settings_one_active" in str(error):
            raise HTTPException(
                status_code=409,
                detail="Business settings changed at the same time. Refresh and try again.",
            )
        raise HTTPException(
            status_code=500,
            detail="Unable to save business settings.",
        )
