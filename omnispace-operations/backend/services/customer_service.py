
import logging
import re

from fastapi import HTTPException
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase

logger = logging.getLogger(__name__)


def get_customers(search: str | None = None):
    try:
        query = (
            admin_supabase
            .table("customers")
            .select("*")
            .order("full_name")
        )

        if search:
            search = search.strip()
            if search:
                if re.fullmatch(r"#[0-9]{1,18}", search):
                    query = query.eq("id", int(search[1:]))
                else:
                    # Keep PostgREST operators and wildcards out of the OR expression.
                    term = re.sub(r"[^\w@.+ '-]", " ", search[:128]).replace("_", " ").strip()
                    if not term:
                        return []
                    query = query.or_(",".join(
                        f'{field}.ilike."*{term}*"' for field in ("full_name", "email", "phone")
                    ))

        return query.execute().data or []

    except APIError as error:
        logger.exception("Failed to retrieve customers")
        raise HTTPException(
            status_code=500,
            detail="Failed to retrieve customers."
        ) from error


def get_customer(customer_id: int):
    try:
        result = (
            admin_supabase
            .table("customers")
            .select("*")
            .eq("id", customer_id)
            .maybe_single()
            .execute()
        )

        if not result.data:
            raise HTTPException(
                status_code=404,
                detail="Customer not found."
            )

        return result.data

    except HTTPException:
        raise
    except APIError as error:
        logger.exception("Failed to retrieve customer")
        raise HTTPException(
            status_code=500,
            detail="Failed to retrieve customer."
        ) from error


def check_contact(fields: dict, current_id: int | None = None):
    if not fields.get("email"):
        return
    email = fields["email"].strip().lower()
    pattern = re.sub(r"([%_])", r"\\\1", email)
    matches = admin_supabase.table("customers").select("id").ilike("email", pattern)
    if current_id is not None:
        matches = matches.neq("id", current_id)
    if matches.limit(1).execute().data:
        raise HTTPException(status_code=409, detail="Email already registered. Find the existing customer.")
    fields["email"] = email


def create_customer(customer_data: dict):
    try:
        check_contact(customer_data)
        result = (
            admin_supabase
            .table("customers")
            .insert(customer_data)
            .execute()
        )

        if not result.data:
            raise HTTPException(
                status_code=500,
                detail="Customer creation failed."
            )

        return result.data[0]

    except APIError as error:
        logger.exception("Failed to create customer")
        raise HTTPException(
            status_code=400,
            detail="Failed to create customer. Check the submitted information."
        ) from error


def update_customer(customer_id: int, customer_data: dict):
    try:
        existing = get_customer(customer_id)

        # Do not overwrite existing values with fields the user did not submit.
        updates = {
            key: value
            for key, value in customer_data.items()
            if key in {"full_name", "email", "phone", "address"}
        }

        if updates.get("email") != existing.get("email"):
            check_contact(updates, customer_id)
        if not updates:
            raise HTTPException(
                status_code=400,
                detail="No customer information was provided."
            )

        result = (
            admin_supabase
            .table("customers")
            .update(updates)
            .eq("id", customer_id)
            .execute()
        )

        if not result.data:
            raise HTTPException(
                status_code=404,
                detail="Customer not found."
            )

        return result.data[0]

    except HTTPException:
        raise
    except APIError as error:
        logger.exception("Failed to update customer")
        raise HTTPException(
            status_code=400,
            detail="Failed to update customer."
        ) from error


def get_customer_profile(customer_id: int):
    """Return only fields intended for the signed-in customer's profile."""
    try:
        result = (
            admin_supabase.table("customers")
            .select("id, full_name, email, phone, address, created_at")
            .eq("id", customer_id)
            .maybe_single()
            .execute()
        )
        if not result.data:
            raise HTTPException(status_code=404, detail="Customer profile not found.")
        return result.data
    except HTTPException:
        raise
    except APIError as error:
        logger.exception("Failed to retrieve customer profile")
        raise HTTPException(status_code=500, detail="Failed to retrieve customer profile.") from error


def update_customer_profile(customer_id: int, profile_data: dict):
    """Update only customer-editable profile fields; identity and email are immutable here."""
    updates = {key: value for key, value in profile_data.items()
               if key in {"full_name", "phone", "address"}}
    if "full_name" in updates and updates["full_name"] is None:
        raise HTTPException(status_code=422, detail="Full name cannot be empty.")
    if not updates:
        raise HTTPException(status_code=400, detail="No profile information was provided.")
    try:
        result = (
            admin_supabase.table("customers")
            .update(updates)
            .eq("id", customer_id)
            .execute()
        )
        if not result.data:
            raise HTTPException(status_code=404, detail="Customer profile not found.")
        return get_customer_profile(customer_id)
    except HTTPException:
        raise
    except APIError as error:
        logger.exception("Failed to update customer profile")
        raise HTTPException(status_code=400, detail="Failed to update customer profile.") from error


def get_customer_history(customer_id: int):
    try:
        get_customer(customer_id)

        result = (
            admin_supabase
            .table("sales")
            .select(
                "id, order_number, sales_channel, status, payment_status, "
                "payment_method, subtotal, discount, delivery_fee, "
                "tax_amount, total_amount, created_at"
            )
            .eq("customer_id", customer_id)
            .order("created_at", desc=True)
            .execute()
        )

        return result.data or []

    except HTTPException:
        raise
    except APIError as error:
        logger.exception("Failed to retrieve customer history")
        raise HTTPException(
            status_code=500,
            detail="Failed to retrieve customer purchase history."
        ) from error
