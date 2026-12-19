
from fastapi import APIRouter, Depends, HTTPException, status

from backend.auth import get_current_user
from backend.user_service import identify_customer
from backend.permissions import require_permission

from backend.schemas.review import (
    ProductReviewCreate,
    ProductReviewUpdate,
    ProductReviewModeration,
)

from backend.services.review_service import (
    submit_review,
    get_product_reviews,
    get_customer_reviews,
    update_review,
    delete_review,
    get_product_rating_summary,
    get_pending_reviews,
    moderate_review,
)

router = APIRouter(
    prefix="/reviews",
    tags=["Product Reviews"]
)


def get_customer_id(auth_user):
    current_user = identify_customer(auth_user)

    if current_user["account_type"] != "customer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only customer accounts can manage product reviews."
        )

    return current_user["customer_id"]


@router.get("/product/{product_id}")
def retrieve_product_reviews(product_id: int):
    if product_id <= 0:
        raise HTTPException(
            status_code=400,
            detail="Invalid product ID."
        )

    return get_product_reviews(product_id)


@router.get("/my")
def retrieve_customer_reviews(
    auth_user=Depends(get_current_user)
):
    customer_id = get_customer_id(auth_user)
    return get_customer_reviews(customer_id)


@router.post("/", status_code=status.HTTP_201_CREATED)
def create_product_review(
    review_data: ProductReviewCreate,
    auth_user=Depends(get_current_user)
):
    customer_id = get_customer_id(auth_user)

    return submit_review(
        customer_id,
        review_data.model_dump()
    )


@router.patch("/{review_id}")
def edit_product_review(
    review_id: int,
    review_data: ProductReviewUpdate,
    auth_user=Depends(get_current_user)
):
    if review_id <= 0:
        raise HTTPException(
            status_code=400,
            detail="Invalid review ID."
        )

    customer_id = get_customer_id(auth_user)

    return update_review(
        customer_id,
        review_id,
        review_data.model_dump(exclude_unset=True)
    )


@router.delete("/{review_id}")
def remove_product_review(
    review_id: int,
    auth_user=Depends(get_current_user)
):
    if review_id <= 0:
        raise HTTPException(
            status_code=400,
            detail="Invalid review ID."
        )

    customer_id = get_customer_id(auth_user)

    return delete_review(customer_id, review_id)


@router.get("/product/{product_id}/summary")
def retrieve_product_rating_summary(product_id: int):
    if product_id <= 0:
        raise HTTPException(
            status_code=400,
            detail="Invalid product ID."
        )

    return get_product_rating_summary(product_id)


@router.get("/staff/pending")
def list_pending_product_reviews(
    staff=Depends(require_permission("reviews.view")),
):
    return get_pending_reviews()


@router.patch("/staff/{review_id}/moderation")
def moderate_product_review(
    review_id: int,
    moderation: ProductReviewModeration,
    staff=Depends(require_permission("reviews.moderate")),
):
    if review_id <= 0:
        raise HTTPException(
            status_code=400,
            detail="Invalid review ID.",
        )

    return moderate_review(review_id, moderation.status)
