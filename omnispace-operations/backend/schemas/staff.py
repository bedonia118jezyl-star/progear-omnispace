from datetime import date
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
    job_title: str = Field(min_length=1, max_length=120)
    location_id: int | None = Field(default=None, gt=0)
    employment_start_date: date | None = None


class StaffUpdate(BaseModel):
    full_name: str | None = Field(
        default=None,
        min_length=1,
        max_length=255
    )
    role: StaffRole | None = None
    job_title: str | None = Field(default=None, min_length=1, max_length=120)
    location_id: int | None = Field(default=None, gt=0)
    employment_start_date: date | None = None


class StaffStatusUpdate(BaseModel):
    is_active: bool


class StaffAccessUpdate(BaseModel):
    access_status: Literal["active", "suspended"]
