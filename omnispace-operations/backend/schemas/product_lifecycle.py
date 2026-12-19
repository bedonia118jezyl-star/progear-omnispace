from pydantic import BaseModel


class ProductStatusUpdate(BaseModel):
    is_active: bool
