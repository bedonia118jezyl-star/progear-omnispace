import logging
import os
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase
from backend.schemas.staff import (
    StaffCreate,
    StaffUpdate,
    StaffStatusUpdate,
    StaffAccessUpdate,
)

logger = logging.getLogger(__name__)
BUSINESS_TZ = ZoneInfo("Asia/Manila")


def business_date():
    return datetime.now(BUSINESS_TZ).date()


def _coerce_date(value):
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        return date.fromisoformat(value[:10])
    raise ValueError("Invalid staff employment date.")


def validate_staff_assignment(role, job_title, location_id):
    expected = {
        ("Admin", "Administrator"): None,
        ("Manager", "Store Manager"): "Store",
        ("Manager", "Warehouse Manager"): "Warehouse",
        ("Inventory Staff", "Store Inventory Staff"): "Store",
        ("Inventory Staff", "Warehouse Inventory Staff"): "Warehouse",
        ("Sales Staff", "Sales Staff"): "Store",
    }
    key = (role, job_title)
    if key not in expected:
        raise HTTPException(status_code=400, detail="Job title does not match the authorization role.")
    required_location_type = expected[key]
    if required_location_type is None:
        if location_id is not None:
            raise HTTPException(status_code=400, detail="The Admin position is organization-wide and must not have a location assignment.")
        return
    if location_id is None:
        raise HTTPException(status_code=400, detail="A workplace location is required for this position.")
    location = (admin_supabase.table("inventory_locations")
                .select("id, location_type, is_active")
                .eq("id", location_id).maybe_single().execute()).data
    if not location or not location["is_active"] or location["location_type"] != required_location_type:
        raise HTTPException(status_code=400, detail="The selected active location does not match this position.")

STAFF_FIELDS = (
    "id, full_name, email, role, job_title, location_id, "
    "employment_start_date, employment_end_date, is_active, "
    "provisioning_status, access_status, access_revoked_before, "
    "created_at, auth_user_id"
)


def _record_staff_event(actor, target_staff_id, event_type, details=None):
    try:
        admin_supabase.table("staff_account_events").insert({
            "actor_staff_id": actor.get("staff_id") if actor else None,
            "target_staff_id": target_staff_id,
            "event_type": event_type,
            "details": details or {},
        }).execute()
    except Exception:
        # Log a serious operational error; never log email links, passwords,
        # access tokens, or other authentication material.
        logger.exception("Staff account audit event could not be recorded")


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


def create_staff(staff: StaffCreate, current_user):
    auth_user_id = None

    try:
        validate_staff_assignment(staff.role, staff.job_title, staff.location_id)
        if staff.employment_start_date and staff.employment_start_date > business_date():
            raise HTTPException(status_code=400, detail="Employment start date cannot be in the future.")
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

        invite_options = {
            "data": {
                "full_name": staff.full_name,
                "account_type": "staff"
            }
        }
        invite_redirect = os.getenv("SUPABASE_STAFF_INVITE_REDIRECT_URL")
        if invite_redirect:
            invite_options["redirect_to"] = invite_redirect
        invitation = admin_supabase.auth.admin.invite_user_by_email(email, invite_options)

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
                "job_title": staff.job_title.strip(),
                "location_id": staff.location_id,
                "employment_start_date": (
                    staff.employment_start_date.isoformat()
                    if staff.employment_start_date else business_date().isoformat()
                ),
                "is_active": True,
                "provisioning_status": "invited",
                "access_status": "active",
                "auth_user_id": auth_user_id
            })
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=500,
                detail="Staff record could not be created."
            )

        _record_staff_event(current_user, response.data[0]["id"], "invited", {
            "role": staff.role,
            "job_title": staff.job_title,
            "location_id": staff.location_id,
        })
        return response.data[0]

    except HTTPException:
        _cleanup_invited_user(auth_user_id)
        raise

    except APIError:
        _cleanup_invited_user(auth_user_id)

        logger.exception("Staff creation failed")
        raise HTTPException(
            status_code=400,
            detail="Unable to create staff. Check the email and supplied information."
        )

    except Exception:
        _cleanup_invited_user(auth_user_id)

        logger.exception("Staff creation failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to create staff account."
        )


def _cleanup_invited_user(auth_user_id):
    if not auth_user_id:
        return
    try:
        admin_supabase.auth.admin.delete_user(auth_user_id)
    except Exception:
        logger.exception("Unable to clean up the newly-created staff Auth identity")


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

        assignment = {
            "role": changes.get("role", current["role"]),
            "job_title": changes.get("job_title", current["job_title"]),
            "location_id": changes.get("location_id", current["location_id"]),
        }
        validate_staff_assignment(**assignment)

        new_start = _coerce_date(changes.get("employment_start_date", current.get("employment_start_date")))
        new_end = _coerce_date(current.get("employment_end_date"))
        if new_start and new_start > business_date():
            raise HTTPException(status_code=400, detail="Employment start date cannot be in the future.")
        if new_start and new_end and new_end < new_start:
            raise HTTPException(status_code=400, detail="Employment end date cannot be before the start date.")
        if "employment_start_date" in changes:
            changes["employment_start_date"] = new_start.isoformat() if new_start else None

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

        _record_staff_event(current_user, staff_id, "staff_updated", {
            "changed_fields": sorted(changes.keys()),
            "role": response.data[0]["role"],
            "job_title": response.data[0]["job_title"],
            "location_id": response.data[0]["location_id"],
        })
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
        .eq("access_status", "active")
        .eq("provisioning_status", "active")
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
            and current["access_status"] == "active"
            and current["provisioning_status"] == "active"
            and not status_data.is_active
        ):
            protect_last_active_admin(staff_id)

        if current["is_active"] == status_data.is_active:
            return current

        if status_data.is_active and current.get("employment_end_date") is not None:
            raise HTTPException(
                status_code=409,
                detail="Rehiring is not supported by the current employment history model. Keep this former employee record and contact an Admin before creating a new staff record.",
            )

        today = business_date().isoformat()
        changes = {
            "is_active": status_data.is_active,
            "employment_end_date": None if status_data.is_active else today,
        }
        if not status_data.is_active:
            changes["access_revoked_before"] = datetime.now(timezone.utc).isoformat()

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

        _record_staff_event(
            current_user,
            staff_id,
            "employment_reactivated" if status_data.is_active else "employment_ended",
            {"employment_end_date": changes["employment_end_date"]},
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


def change_staff_access(staff_id: int, access_data: StaffAccessUpdate, current_user):
    try:
        current = (
            admin_supabase.table("staff")
            .select(STAFF_FIELDS)
            .eq("id", staff_id)
            .maybe_single()
            .execute()
        ).data
        if not current:
            raise HTTPException(status_code=404, detail="Staff member not found.")

        is_suspending = access_data.access_status == "suspended"
        if current.get("auth_user_id") == current_user.get("user_id") and is_suspending:
            raise HTTPException(status_code=400, detail="You cannot suspend your own account.")

        if (
            current["role"] == "Admin"
            and current["is_active"]
            and current["provisioning_status"] == "active"
            and current["access_status"] == "active"
            and is_suspending
        ):
            protect_last_active_admin(staff_id)

        if current["access_status"] == access_data.access_status:
            return current

        update = {"access_status": access_data.access_status}
        event_type = "access_suspended" if is_suspending else "access_restored"
        if is_suspending:
            update["access_revoked_before"] = datetime.now(timezone.utc).isoformat()

        response = (
            admin_supabase.table("staff")
            .update(update)
            .eq("id", staff_id)
            .execute()
        )
        if not response.data:
            raise HTTPException(status_code=404, detail="Staff member not found.")

        _record_staff_event(current_user, staff_id, event_type, {"access_status": access_data.access_status})
        return response.data[0]
    except HTTPException:
        raise
    except Exception:
        logger.exception("Staff account access update failed")
        raise HTTPException(status_code=500, detail="Unable to update staff account access.")


def activate_invited_staff(auth_user):
    auth_user_id = getattr(auth_user, "id", None)
    if not auth_user_id:
        raise HTTPException(status_code=401, detail="Authentication required.")

    try:
        current = (
            admin_supabase.table("staff")
            .select(STAFF_FIELDS)
            .eq("auth_user_id", auth_user_id)
            .maybe_single()
            .execute()
        ).data
        if not current or current["provisioning_status"] != "invited":
            raise HTTPException(status_code=403, detail="No pending ProGear staff invitation is associated with this account.")
        if not current["is_active"] or current["access_status"] != "active":
            raise HTTPException(status_code=403, detail="This staff invitation is no longer active.")
        if not (getattr(auth_user, "email_confirmed_at", None) or getattr(auth_user, "confirmed_at", None)):
            raise HTTPException(status_code=403, detail="Accept the invitation from your email before activating the staff account.")

        response = (
            admin_supabase.table("staff")
            .update({"provisioning_status": "active"})
            .eq("id", current["id"])
            .eq("provisioning_status", "invited")
            .execute()
        )
        if not response.data:
            raise HTTPException(status_code=409, detail="The invitation has already changed; ask a ProGear Admin for help.")

        actor = {"staff_id": current["id"]}
        _record_staff_event(actor, current["id"], "invitation_accepted")
        return response.data[0]
    except HTTPException:
        raise
    except Exception:
        logger.exception("Staff invitation activation failed")
        raise HTTPException(status_code=500, detail="Unable to activate this staff account.")


def resend_staff_invitation(staff_id: int, current_user):
    try:
        current = admin_supabase.table("staff").select(STAFF_FIELDS).eq("id", staff_id).maybe_single().execute().data
        if not current:
            raise HTTPException(status_code=404, detail="Staff member not found.")
        if current["provisioning_status"] != "invited":
            raise HTTPException(status_code=409, detail="Only a pending invitation can be resent.")
        admin_supabase.auth.resend({"type": "invite", "email": current["email"]})
        _record_staff_event(current_user, staff_id, "invitation_resent")
        return {"message": "Invitation resend requested. Confirm delivery through the configured email provider."}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Staff invitation resend failed")
        raise HTTPException(status_code=502, detail="Unable to resend the invitation. Verify Auth email delivery settings.")


def cancel_staff_invitation(staff_id: int, current_user):
    try:
        current = admin_supabase.table("staff").select(STAFF_FIELDS).eq("id", staff_id).maybe_single().execute().data
        if not current:
            raise HTTPException(status_code=404, detail="Staff member not found.")
        if current["provisioning_status"] != "invited":
            raise HTTPException(status_code=409, detail="Only a pending invitation can be cancelled.")
        response = admin_supabase.table("staff").update({
            "provisioning_status": "cancelled",
            "access_status": "suspended",
            "access_revoked_before": datetime.now(timezone.utc).isoformat(),
        }).eq("id", staff_id).eq("provisioning_status", "invited").execute()
        if not response.data:
            raise HTTPException(status_code=409, detail="The invitation has already changed.")
        _record_staff_event(current_user, staff_id, "invitation_cancelled")
        return response.data[0]
    except HTTPException:
        raise
    except Exception:
        logger.exception("Staff invitation cancellation failed")
        raise HTTPException(status_code=500, detail="Unable to cancel the staff invitation.")


def initiate_staff_password_recovery(staff_id: int, current_user):
    try:
        current = admin_supabase.table("staff").select(STAFF_FIELDS).eq("id", staff_id).maybe_single().execute().data
        if not current:
            raise HTTPException(status_code=404, detail="Staff member not found.")
        if current["provisioning_status"] != "active" or not current["is_active"]:
            raise HTTPException(status_code=409, detail="Password recovery is available only for onboarded, employed staff.")

        options = {}
        recovery_redirect = os.getenv("SUPABASE_STAFF_RECOVERY_REDIRECT_URL")
        if recovery_redirect:
            options["redirect_to"] = recovery_redirect
        admin_supabase.auth.reset_password_for_email(current["email"], options=options)
        _record_staff_event(current_user, staff_id, "password_recovery_requested")
        return {"message": "Recovery request submitted. Verify email delivery with the configured Auth provider."}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin-initiated staff password recovery failed")
        raise HTTPException(status_code=502, detail="Unable to submit password recovery. Verify Auth email delivery and redirect configuration.")
