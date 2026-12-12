from typing import Literal
from pydantic import BaseModel, Field, PositiveInt


class StockAdjustment(BaseModel):
    variant_id: PositiveInt
    location_id: PositiveInt
    quantity_change: int = Field(ne=0)
    movement_type: Literal["Adjustment", "Damage"] = "Adjustment"
    notes: str | None = None


class StockTransfer(BaseModel):
    variant_id: PositiveInt
    source_location_id: PositiveInt
    destination_location_id: PositiveInt
    quantity: PositiveInt
    notes: str | None = None