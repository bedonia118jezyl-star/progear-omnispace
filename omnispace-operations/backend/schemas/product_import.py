from pydantic import BaseModel, Field

from backend.schemas.product import ProductCreate


class ProductBulkImport(BaseModel):
    products: list[ProductCreate] = Field(min_length=1, max_length=100)