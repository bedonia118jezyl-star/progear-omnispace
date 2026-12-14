from fastapi import APIRouter, Depends

from backend.permissions import require_permission
from backend.schemas.settings import BusinessSettingsUpdate
from backend.services.settings_service import (
    get_business_settings,
    save_business_settings,
)


router = APIRouter(prefix="/settings", tags=["Settings"])


@router.get("/business")
def read_business_settings(
    current_user=Depends(require_permission("settings.view")),
):
    return {"configuration": get_business_settings()}


@router.put("/business")
def update_business_settings(
    settings: BusinessSettingsUpdate,
    current_user=Depends(require_permission("settings.update")),
):
    return {"configuration": save_business_settings(settings)}
