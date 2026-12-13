from pydantic import BaseModel, Field


class LoyaltyAdjustmentCreate(BaseModel):
    customer_id: int = Field(gt=0)
    points_change: int
    description: str = Field(min_length=5, max_length=500)