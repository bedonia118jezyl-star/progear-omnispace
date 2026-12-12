from datetime import date
from decimal import Decimal
from pydantic import BaseModel, Field, PositiveInt


class PurchaseItemCreate(BaseModel):
    variant_id: PositiveInt
    quantity: PositiveInt
    unit_cost: Decimal = Field(ge=0, max_digits=12, decimal_places=2)


class PurchaseCreate(BaseModel):
    supplier_id: PositiveInt
    purchase_date: date = Field(default_factory=date.today)
    notes: str | None = None
    items: list[PurchaseItemCreate] = Field(min_length=1)


class PurchaseUpdate(BaseModel):
    supplier_id: PositiveInt | None = None
    purchase_date: date | None = None
    notes: str | None = None
    items: list[PurchaseItemCreate] | None = Field(
        default=None,
        min_length=1
    )


class PurchaseReceiveItem(BaseModel):
    purchase_item_id: PositiveInt
    quantity_received: PositiveInt
    unit_cost: Decimal = Field(ge=0, max_digits=12, decimal_places=2)


class PurchaseReceive(BaseModel):
    location_id: PositiveInt
    receipt_number: str = Field(min_length=1, max_length=100)
    items: list[PurchaseReceiveItem] = Field(min_length=1)
    notes: str | None = None