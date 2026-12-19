from fastapi import APIRouter, Depends
from backend.auth import get_current_user

from backend.permissions import require_permission
from backend.schemas.staff import (
    StaffCreate,
    StaffUpdate,
    StaffStatusUpdate,
    StaffAccessUpdate,
)
from backend.services.staff_service import (
    get_staff,
    create_staff,
    update_staff,
    update_staff_status,
    change_staff_access,
    activate_invited_staff,
    resend_staff_invitation,
    cancel_staff_invitation,
    initiate_staff_password_recovery,
)
from backend.supabase_client import admin_supabase

router = APIRouter(
    prefix="/staff",
    tags=["Staff"]
)


@router.get("/")
def list_staff(
    current_user=Depends(
        require_permission("staff.view")
    )
):
    return get_staff()


@router.post("/")
def add_staff(
    staff: StaffCreate,
    current_user=Depends(
        require_permission("*")
    )
):
    return create_staff(staff, current_user)


@router.put("/{staff_id}")
def edit_staff(
    staff_id: int,
    staff: StaffUpdate,
    current_user=Depends(
        require_permission("*")
    )
):
    return update_staff(
        staff_id,
        staff,
        current_user
    )


@router.patch("/{staff_id}/status")
def change_staff_status(
    staff_id: int,
    status_data: StaffStatusUpdate,
    current_user=Depends(
        require_permission("*")
    )
):
    return update_staff_status(
        staff_id,
        status_data,
        current_user
    )


@router.post("/activate-invitation")
def accept_staff_invitation(auth_user=Depends(get_current_user)):
    """Finish onboarding after the invited user confirms email and password."""
    return activate_invited_staff(auth_user)


@router.patch("/{staff_id}/access")
def change_staff_account_access(
    staff_id: int,
    access_data: StaffAccessUpdate,
    current_user=Depends(require_permission("*")),
):
    return change_staff_access(staff_id, access_data, current_user)


@router.post("/{staff_id}/resend-invitation")
def resend_staff_invitation_email(
    staff_id: int,
    current_user=Depends(require_permission("*")),
):
    return resend_staff_invitation(staff_id, current_user)


@router.post("/{staff_id}/cancel-invitation")
def cancel_pending_staff_invitation(
    staff_id: int,
    current_user=Depends(require_permission("*")),
):
    return cancel_staff_invitation(staff_id, current_user)


@router.post("/{staff_id}/password-recovery")
def request_staff_password_recovery(
    staff_id: int,
    current_user=Depends(require_permission("*")),
):
    return initiate_staff_password_recovery(staff_id, current_user)


@router.get("/account-events")
def list_staff_account_events(
    current_user=Depends(require_permission("*")),
):
    response = (
        admin_supabase.table("staff_account_events")
        .select("id, actor_staff_id, target_staff_id, event_type, details, created_at")
        .order("created_at", desc=True)
        .limit(250)
        .execute()
    )
    return response.data or []
