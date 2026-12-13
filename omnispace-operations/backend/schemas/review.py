
from pydantic import BaseModel, Field, ConfigDict
from typing import Optional
from typing import Literal


class ProductReviewCreate(BaseModel):
    product_id: int = Field(gt=0)
    sale_item_id: int = Field(gt=0)
    rating: int = Field(ge=1, le=5)
    review_text: Optional[str] = Field(
        default=None,
        max_length=2000
    )


class ProductReviewUpdate(BaseModel):
    rating: Optional[int] = Field(
        default=None,
        ge=1,
        le=5
    )
    review_text: Optional[str] = Field(
        default=None,
        max_length=2000
    )


class ProductReviewResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    customer_id: int
    product_id: int
    sale_item_id: int
    rating: int
    review_text: Optional[str] = None
    status: str
    created_at: str
    updated_at: str

class ProductReviewModeration(BaseModel):
    status: Literal["Approved", "Rejected"]