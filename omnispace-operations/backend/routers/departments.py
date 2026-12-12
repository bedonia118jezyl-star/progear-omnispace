from fastapi import APIRouter

from backend.services.department_service import get_departments

router = APIRouter(
    prefix="/departments",
    tags=["Departments"]
)


@router.get("/")
def list_departments():
    return get_departments()