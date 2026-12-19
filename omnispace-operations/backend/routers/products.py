from fastapi import APIRouter, Depends, HTTPException, Query, status

from backend.permissions import require_permission
from backend.schemas.product import ProductCreate, ProductUpdate
from backend.schemas.product_lifecycle import ProductStatusUpdate
from backend.schemas.product_import import ProductBulkImport

from backend.services.product_service import (
    get_active_products,
    get_active_product,
    create_product,
    update_product,
    bulk_create_products,
)
from backend.services.product_lifecycle_service import (
    list_managed_products,
    get_managed_product,
    set_product_active,
)

router = APIRouter(
    prefix="/products",
    tags=["Products"]
)



@router.get("/")
def list_products(
    department_id: int | None = Query(default=None, gt=0),
    classification_id: int | None = Query(default=None, gt=0),
    activity_id: int | None = Query(default=None, gt=0),
    brand_id: int | None = Query(default=None, gt=0),
    audience: str | None = None,
    size: str | None = None,
    color: str | None = None,
    min_price: float | None = Query(default=None, ge=0),
    max_price: float | None = Query(default=None, ge=0),
    search: str | None = None,
    sort: str = Query(default="name_asc", pattern="^(name_asc|price_asc|price_desc|newest)$"),
    offset: int = Query(default=0, ge=0),
    page_size: int = Query(default=24, ge=1, le=100),
    available_only: bool = False,
):
    return get_active_products(
        department_id=department_id,
        classification_id=classification_id,
        activity_id=activity_id,
        brand_id=brand_id,
        audience=audience,
        size=size,
        color=color,
        min_price=min_price,
        max_price=max_price,
        search=search,
        sort=sort,
        offset=offset,
        page_size=page_size,
        available_only=available_only,
    )


@router.post("/bulk-import")
def import_products(
    import_data: ProductBulkImport,
    current_user=Depends(require_permission("products.create"))
):
    return bulk_create_products(import_data)


@router.get("/management")
def list_products_for_management(
    offset: int = Query(default=0, ge=0),
    page_size: int = Query(default=100, ge=1, le=100),
    status_filter: str = Query(default="active", alias="status", pattern="^(all|active|inactive)$"),
    search: str | None = None,
    department_id: int | None = Query(default=None, gt=0),
    brand_id: int | None = Query(default=None, gt=0),
    audience: str | None = None,
    current_user=Depends(require_permission("products.update")),
):
    if status_filter != "active" and current_user.get("role") not in {"Admin", "Manager"}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin or Manager access is required to view inactive products.")
    return list_managed_products(offset, page_size, status_filter, search, department_id, brand_id, audience)


@router.get("/management/{product_id}")
def retrieve_product_for_management(
    product_id: int,
    current_user=Depends(require_permission("products.update")),
):
    product = get_managed_product(product_id)
    if not product.get("is_active") and current_user.get("role") not in {"Admin", "Manager"}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin or Manager access is required to view inactive products.")
    return product


@router.patch("/{product_id}/status")
def change_product_status(
    product_id: int,
    status_data: ProductStatusUpdate,
    current_user=Depends(require_permission("products.lifecycle")),
):
    return set_product_active(product_id, status_data.is_active, current_user["staff_id"])

@router.get("/{product_id}")
def retrieve_product(product_id: int):
    return get_active_product(product_id)


@router.post("/")
def add_product(
    product: ProductCreate,
    current_user=Depends(require_permission("products.create"))
):
    return create_product(product)


@router.put("/{product_id}")
def edit_product(
    product_id: int,
    product: ProductUpdate,
    current_user=Depends(require_permission("products.update"))
):
    return update_product(product_id, product)
