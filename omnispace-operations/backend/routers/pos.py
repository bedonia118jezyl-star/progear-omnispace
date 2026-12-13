from fastapi import APIRouter, Depends

from backend.permissions import require_permission
from backend.schemas.pos import POSSaleCreate
from backend.services.pos_service import create_pos_sale, get_pos_catalog

router = APIRouter(prefix="/pos", tags=["POS"])


@router.get("/catalog")
def retrieve_pos_catalog(
    current_user=Depends(require_permission("sales.create")),
):
    return get_pos_catalog(current_user["staff_id"])


@router.post("/sales")
def process_pos_sale(
    sale: POSSaleCreate,
    current_user=Depends(require_permission("sales.create")),
):
    return create_pos_sale(sale, current_user["staff_id"])
