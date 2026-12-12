from fastapi import APIRouter, Query

from backend.services.activity_service import (
    get_classifications,
    get_activities
)

router = APIRouter(
    prefix="/activities",
    tags=["Activities"]
)


@router.get("/classifications")
def list_classifications():
    return get_classifications()


@router.get("/")
def list_activities(
    classification_id: int | None = Query(default=None, gt=0)
):
    return get_activities(classification_id)