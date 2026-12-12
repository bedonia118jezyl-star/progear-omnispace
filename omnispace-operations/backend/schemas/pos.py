from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, PositiveInt


class POSItem(BaseModel):
    variant_id: PositiveInt
    quantity: PositiveInt


class POSSaleCreate(BaseModel):
    location_id: PositiveInt
    items: list[POSItem] = Field(min_length=1)
    payment_method: Literal[
        "Cash",
        "Card",
        "E-wallet",
        "Bank Transfer",
        "QR Payment",
        "Other",
    ]
    amount_tendered: Decimal | None = Field(default=None, gt=0)
    customer_id: PositiveInt | None = None
    reference_number: str | None = Field(default=None, max_length=255)
    notes: str | None = Field(default=None, max_length=2000)
