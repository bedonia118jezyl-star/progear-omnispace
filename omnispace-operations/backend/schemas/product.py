
from datetime import datetime
from typing import Optional, Literal

from pydantic import (
    BaseModel,
    Field,
    HttpUrl,
    ConfigDict,
    PositiveInt,
    model_validator,
    field_validator
)


class ProductVariantCreate(BaseModel):
    sku: str = Field(min_length=1, max_length=100)
    size: Optional[str] = None
    color: Optional[str] = None
    material: Optional[str] = None
    price: float = Field(ge=0, le=9999999999.99)
    stock_quantity: int = Field(default=0, ge=0)
    attributes: Optional[dict[str, object]] = None

    @field_validator("sku", mode="before")
    @classmethod
    def validate_sku(cls, value):
        if not isinstance(value, str):
            raise ValueError("SKU must be a string.")

        value = value.strip()

        if not value:
            raise ValueError("SKU cannot be empty.")

        return value


class ProductCreate(BaseModel):
    department_id: int = Field(gt=0)
    brand_id: Optional[int] = Field(default=None, gt=0)

    name: str = Field(min_length=1, max_length=255)
    slug: str = Field(min_length=1, max_length=255)
    description: Optional[str] = None
    image_url: Optional[HttpUrl] = None

    audiences: list[Literal["Men", "Women", "Kids", "Unisex"]] = Field(min_length=1)
    activity_ids: list[PositiveInt] = Field(min_length=1)

    variants: list[ProductVariantCreate] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_unique_skus(self):
        skus = [variant.sku.casefold() for variant in self.variants]

        if len(skus) != len(set(skus)):
            raise ValueError("Each product variant must have a unique SKU.")

        return self


class ProductVariantUpdate(BaseModel):
    id: Optional[PositiveInt] = None
    sku: Optional[str] = Field(default=None, min_length=1, max_length=100)
    size: Optional[str] = None
    color: Optional[str] = None
    material: Optional[str] = None
    price: Optional[float] = Field(
        default=None,
        ge=0,
        le=9999999999.99
    )
    is_active: Optional[bool] = None

    @field_validator("sku", mode="before")
    @classmethod
    def validate_sku(cls, value):
        if value is None:
            return value

        value = value.strip()

        if not value:
            raise ValueError("SKU cannot be empty.")

        return value


class ProductUpdate(BaseModel):
    department_id: Optional[PositiveInt] = None
    brand_id: Optional[PositiveInt] = None

    name: Optional[str] = Field(default=None, min_length=1, max_length=255)
    slug: Optional[str] = Field(default=None, min_length=1, max_length=255)
    description: Optional[str] = None
    image_url: Optional[HttpUrl] = None

    audiences: Optional[list[Literal["Men", "Women", "Kids", "Unisex"]]] = None
    activity_ids: Optional[list[PositiveInt]] = None
    variants: Optional[list[ProductVariantUpdate]] = None

    @model_validator(mode="after")
    def validate_not_empty(self):
        if not self.model_fields_set:
            raise ValueError("At least one field must be provided.")
        return self


class ProductVariantResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    product_id: int
    sku: str
    size: Optional[str] = None
    color: Optional[str] = None
    material: Optional[str] = None
    price: float
    stock_quantity: int
    is_active: bool
    created_at: datetime


class ProductResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    department_id: int
    brand_id: Optional[int] = None
    name: str
    slug: str
    description: Optional[str] = None
    image_url: Optional[str] = None
    is_active: bool
    created_at: datetime
    updated_at: Optional[datetime] = None
