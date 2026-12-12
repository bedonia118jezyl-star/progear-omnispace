from pydantic import BaseModel


class ActivityResponse(BaseModel):
    id: int
    name: str
    slug: str


class ClassificationResponse(BaseModel):
    id: int
    name: str
    slug: str