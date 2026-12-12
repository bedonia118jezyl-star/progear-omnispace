from pydantic import BaseModel, Field


class BrandCreate(BaseModel):
    name: str = Field(min_length=1, max_length=150)


class BrandUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=150)