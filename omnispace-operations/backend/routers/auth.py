
from fastapi import APIRouter, Depends
import os
from pydantic import BaseModel, EmailStr

from backend.auth import get_current_user
from backend.user_service import identify_user
from backend.permissions import ROLE_PERMISSIONS
from backend.supabase_client import admin_supabase

router = APIRouter(prefix="/auth", tags=["Authentication"])


class PasswordRecoveryRequest(BaseModel):
    email: EmailStr


def _send_recovery_email(email: str):
    options = {}
    redirect_to = os.getenv("SUPABASE_PASSWORD_RECOVERY_REDIRECT_URL")
    if redirect_to:
        options["redirect_to"] = redirect_to
    admin_supabase.auth.reset_password_for_email(email, options=options)


@router.get("/me")
def get_current_staff(
    auth_user=Depends(get_current_user)
):
    user = identify_user(auth_user)

    if user["account_type"] != "staff":
        from fastapi import HTTPException, status

        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Staff access required."
        )

    permissions = ROLE_PERMISSIONS.get(user["role"], set())

    return {
        **user,
        "permissions": sorted(permissions),
        "mfa_required": user["role"] in {"Admin", "Manager"},
        "current_aal": getattr(auth_user, "token_assurance_level", None),
    }


@router.post("/password-recovery")
def request_password_recovery(request: PasswordRecoveryRequest):
    """Customer and active Admin recovery; subordinate staff use Admin initiation."""
    email = str(request.email).strip().lower()
    staff_response = (
        admin_supabase.table("staff")
        .select("role, is_active, access_status, provisioning_status")
        .ilike("email", email)
        .limit(1)
        .execute()
    )
    staff = staff_response.data[0] if staff_response.data else None

    if staff:
        if (
            staff["role"] == "Admin"
            and staff["is_active"]
            and staff["access_status"] == "active"
            and staff["provisioning_status"] == "active"
        ):
            _send_recovery_email(email)
        return {"message": "If this account is eligible, a recovery link will be sent to its registered email."}

    customer_response = (
        admin_supabase.table("customers")
        .select("id")
        .ilike("email", email)
        .limit(1)
        .execute()
    )
    if customer_response.data:
        _send_recovery_email(email)

    return {"message": "If this account is eligible, a recovery link will be sent to its registered email."}
