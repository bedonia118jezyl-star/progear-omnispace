
from fastapi import HTTPException, status

from backend.supabase_client import supabase


def identify_user(auth_user):
    user_id = auth_user.id

    # Check whether the authenticated account belongs to staff.
    staff_result = (
        supabase.table("staff")
        .select("id, full_name, email, role, is_active")
        .eq("auth_user_id", user_id)
        .limit(1)
        .execute()
    )

    if staff_result.data:
        staff = staff_result.data[0]

        if not staff["is_active"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff account is inactive."
            )

        return {
            "user_id": user_id,
            "staff_id": staff["id"],
            "account_type": "staff",
            "role": staff["role"],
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
