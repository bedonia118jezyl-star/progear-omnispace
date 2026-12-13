from typing import Literal
from pydantic import BaseModel, EmailStr, Field

StaffRole = Literal[
    "Admin",
    "Manager",
    "Inventory Staff",
    "Sales Staff"
]


class StaffCreate(BaseModel):
    full_name: str = Field(min_length=1, max_length=255)
    email: EmailStr
    role: StaffRole


class StaffUpdate(BaseModel):
    full_name: str | None = Field(
        default=None,
        min_length=1,
        max_length=255
    )
    role: StaffRole | None = None


class StaffStatusUpdate(BaseModel):
    is_active: bool