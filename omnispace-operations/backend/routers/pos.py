from fastapi import APIRouter, Depends

from backend.permissions import require_permission
from backend.schemas.pos import POSSaleCreate
from backend.services.pos_service import create_pos_sale


router = APIRouter(
    prefix="/pos",
    tags=["POS"]
)


@router.post("/sales")
def process_pos_sale(
    sale: POSSaleCreate,
    current_user=Depends(require_permission("sales.create"))
):
    return create_pos_sale(
        sale,
        current_user["staff_id"]
    )