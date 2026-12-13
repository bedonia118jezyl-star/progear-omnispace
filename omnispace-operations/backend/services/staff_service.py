import logging

from fastapi import HTTPException
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase
from backend.schemas.staff import (
    StaffCreate,
    StaffUpdate,
    StaffStatusUpdate
)

logger = logging.getLogger(__name__)

STAFF_FIELDS = (
    "id, full_name, email, role, is_active, "
    "created_at, auth_user_id"
)


def get_staff():
    try:
        response = (
            admin_supabase.table("staff")
            .select(STAFF_FIELDS)
            .order("full_name")
            .execute()
        )
        return response.data or []

    except Exception:
        logger.exception("Staff retrieval failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve staff records."
        )


def create_staff(staff: StaffCreate):
    auth_user_id = None

    try:
        email = str(staff.email).lower().strip()

        existing = (
            admin_supabase.table("staff")
            .select("id")
            .eq("email", email)
            .limit(1)
            .execute()
        )

        if existing.data:
            raise HTTPException(
                status_code=409,
                detail="A staff record with this email already exists."
            )

        invitation = (
            admin_supabase.auth.admin.invite_user_by_email(
                email,
                {
                    "data": {
                        "full_name": staff.full_name,
                        "account_type": "staff"
                    }
                }
            )
        )

        invited_user = getattr(invitation, "user", None)

        if not invited_user or not invited_user.id:
            raise HTTPException(
                status_code=500,
                detail="Supabase did not return an invited user."
            )

        auth_user_id = invited_user.id

        response = (
            admin_supabase.table("staff")
            .insert({
                "full_name": staff.full_name.strip(),
                "email": email,
                "role": staff.role,
                "is_active": True,
                "auth_user_id": auth_user_id
            })
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=500,
                detail="Staff record could not be created."
            )

        return response.data[0]

    except HTTPException:
        if auth_user_id:
            try:
                admin_supabase.auth.admin.delete_user(auth_user_id)
            except Exception:
                logger.exception(
                    "Unable to clean up invited Auth user."
                )
        raise

    except APIError:
        if auth_user_id:
            try:
                admin_supabase.auth.admin.delete_user(auth_user_id)
            except Exception:
                logger.exception(
                    "Unable to clean up invited Auth user."
                )

        logger.exception("Staff creation failed")
        raise HTTPException(
            status_code=400,
            detail="Unable to create staff. Check the email and supplied information."
        )

    except Exception:
        if auth_user_id:
            try:
                admin_supabase.auth.admin.delete_user(auth_user_id)
            except Exception:
                logger.exception(
                    "Unable to clean up invited Auth user."
                )

        logger.exception("Staff creation failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to create staff account."
        )


def update_staff(staff_id: int, staff: StaffUpdate, current_user):
    changes = staff.model_dump(exclude_unset=True)

    if not changes:
        raise HTTPException(
            status_code=400,
            detail="No staff information provided."
        )

    try:
        current = (
            admin_supabase.table("staff")
            .select(STAFF_FIELDS)
            .eq("id", staff_id)
            .maybe_single()
            .execute()
        ).data

        if not current:
            raise HTTPException(
                status_code=404,
                detail="Staff member not found."
            )

        if (
            current["role"] == "Admin"
            and changes.get("role") != "Admin"
            and changes.get("role") is not None
            and current["is_active"]
        ):
            protect_last_active_admin(staff_id)

        if (
            current["auth_user_id"]
            and current["auth_user_id"] == current_user["user_id"]
            and changes.get("role") not in (None, "Admin")
        ):
            raise HTTPException(
                status_code=400,
                detail="You cannot remove your own Admin role."
            )

        response = (
            admin_supabase.table("staff")
            .update(changes)
            .eq("id", staff_id)
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=404,
                detail="Staff member not found."
            )

        return response.data[0]

    except HTTPException:
        raise
    except Exception:
        logger.exception("Staff update failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to update staff information."
        )


def protect_last_active_admin(excluded_staff_id: int):
    admins = (
        admin_supabase.table("staff")
        .select("id")
        .eq("role", "Admin")
        .eq("is_active", True)
        .execute()
    ).data or []

    remaining = [
        admin for admin in admins
        if admin["id"] != excluded_staff_id
    ]

    if not remaining:
        raise HTTPException(
            status_code=400,
            detail="The last active Admin cannot be demoted or deactivated."
        )


def update_staff_status(
    staff_id: int,
    status_data: StaffStatusUpdate,
    current_user
):
    try:
        current = (
            admin_supabase.table("staff")
            .select(STAFF_FIELDS)
            .eq("id", staff_id)
            .maybe_single()
            .execute()
        ).data

        if not current:
            raise HTTPException(
                status_code=404,
                detail="Staff member not found."
            )

        if (
            current["auth_user_id"]
            and current["auth_user_id"] == current_user["user_id"]
            and not status_data.is_active
        ):
            raise HTTPException(
                status_code=400,
                detail="You cannot deactivate your own account."
            )

        if (
            current["role"] == "Admin"
            and current["is_active"]
            and not status_data.is_active
        ):
            protect_last_active_admin(staff_id)

        response = (
            admin_supabase.table("staff")
            .update({"is_active": status_data.is_active})
            .eq("id", staff_id)
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=404,
                detail="Staff member not found."
            )

        return response.data[0]

    except HTTPException:
        raise
    except Exception:
        logger.exception("Staff status update failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to update staff status."
        )