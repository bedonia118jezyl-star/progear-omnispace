from fastapi import HTTPException, status


ORGANIZATION_WIDE_ROLES = {"Admin", "Manager"}


def inventory_location_scope(current_user: dict, requested_location_id: int | None = None) -> int | None:
    """Return an authorized inventory location filter for an authenticated staff member.

    Admins and Managers retain organization-wide access. Inventory Staff are
    restricted to the location attached to the staff identity resolved from the
    validated session. No location or role value is accepted from the request.
    """
    role = current_user.get("role")
    if role in ORGANIZATION_WIDE_ROLES:
        return requested_location_id

    if role != "Inventory Staff":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access inventory locations.",
        )

    assigned_location_id = current_user.get("location_id")
    if not isinstance(assigned_location_id, int) or assigned_location_id <= 0:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account has no assigned inventory location.",
        )

    if requested_location_id is not None and requested_location_id != assigned_location_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You may only access inventory at your assigned location.",
        )

    return assigned_location_id


def require_inventory_location(current_user: dict, location_id: int) -> None:
    inventory_location_scope(current_user, location_id)

