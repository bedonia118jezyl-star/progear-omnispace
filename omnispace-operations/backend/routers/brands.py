from fastapi import APIRouter, Depends

from backend.permissions import require_permission
from backend.schemas.brand import BrandCreate, BrandUpdate

from backend.services.brand_service import (
    get_brands,
    create_brand,
    update_brand
)

router = APIRouter(
    prefix="/brands",
    tags=["Brands"]
)


@router.get("/")
def list_brands():
    return get_brands()


@router.post("/")
def add_brand(
    brand: BrandCreate,
    current_user=Depends(require_permission("products.create"))
):
    return create_brand(brand)


@router.put("/{brand_id}")
def edit_brand(
    brand_id: int,
    brand: BrandUpdate,
    current_user=Depends(require_permission("products.update"))
):
    return update_brand(brand_id, brand)