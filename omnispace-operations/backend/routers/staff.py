from fastapi import APIRouter, Depends

from backend.permissions import require_permission
from backend.schemas.staff import (
    StaffCreate,
    StaffUpdate,
    StaffStatusUpdate
)
from backend.services.staff_service import (
    get_staff,
    create_staff,
    update_staff,
    update_staff_status
)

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
    return create_staff(staff)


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