
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status

from backend.supabase_client import supabase

BUSINESS_TZ = ZoneInfo("Asia/Manila")


def identify_user(auth_user):
    user_id = auth_user.id

    # Check whether the authenticated account belongs to staff.
    staff_result = (
        supabase.table("staff")
        .select("id, full_name, email, role, location_id, is_active, employment_start_date, employment_end_date, access_status, provisioning_status, access_revoked_before")
        .eq("auth_user_id", user_id)
        .limit(1)
        .execute()
    )

    if staff_result.data:
        staff = staff_result.data[0]

        if not staff["is_active"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff employment is inactive."
            )

        today = datetime.now(BUSINESS_TZ).date().isoformat()
        if staff.get("employment_start_date") and staff["employment_start_date"] > today:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Staff employment has not started.")
        if staff.get("employment_end_date") and staff["employment_end_date"] < today:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Staff employment has ended.")

        if staff["provisioning_status"] != "active":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="The staff invitation must be accepted and activated by a ProGear Admin."
            )

        if staff["access_status"] != "active":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff account access is suspended. Contact a ProGear Admin."
            )

        revoked_before = staff.get("access_revoked_before")
        if revoked_before:
            revoked_at = datetime.fromisoformat(revoked_before.replace("Z", "+00:00"))
            issued_at = getattr(auth_user, "token_issued_at", None)
            # JWT `iat` is whole-second precision; require a token from the
            # first full second after revocation to avoid accepting old tokens.
            if issued_at is None or issued_at < int(revoked_at.timestamp()) + 1:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Your session was revoked. Sign in again to continue.",
                    headers={"WWW-Authenticate": "Bearer"},
                )

        return {
            "user_id": user_id,
            "staff_id": staff["id"],
            "account_type": "staff",
            "role": staff["role"],
            "location_id": staff.get("location_id"),
            "name": staff["full_name"],
            "email": staff["email"]
        }

    # If not staff, check whether the account belongs to a customer.
    customer_result = (
        supabase.table("customers")
        .select("id, full_name, email")
        .eq("auth_user_id", user_id)
        .limit(1)
        .execute()
    )

    if customer_result.data:
        customer = customer_result.data[0]

        return {
            "user_id": user_id,
            "customer_id": customer["id"],
            "account_type": "customer",
            "role": "Customer",
            "name": customer["full_name"],
            "email": customer["email"]
        }

    # Reject authenticated accounts without an application record.
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="No ProGear account is associated with this user."
    )


def identify_customer(auth_user):
    """Resolve the signed-in user's customer identity for customer-only routes.

    A single Auth identity may have both a staff row and a customer row. Staff
    routes continue to use identify_user(), which prefers staff authorization;
    customer routes resolve only the customer row linked to this Auth user.
    No customer ID is accepted from the caller.
    """
    customer_result = (
        supabase.table("customers")
        .select("id, full_name, email")
        .eq("auth_user_id", auth_user.id)
        .limit(1)
        .execute()
    )

    if not customer_result.data:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only customer accounts can access this feature.",
        )

    customer = customer_result.data[0]
    return {
        "user_id": auth_user.id,
        "customer_id": customer["id"],
        "account_type": "customer",
        "role": "Customer",
        "name": customer["full_name"],
        "email": customer["email"],
    }
