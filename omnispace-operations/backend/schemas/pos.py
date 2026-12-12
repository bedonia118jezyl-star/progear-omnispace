from decimal import Decimal
from pydantic import BaseModel, Field, PositiveInt
from typing import Literal


class POSItem(BaseModel):
    variant_id: PositiveInt
    quantity: PositiveInt


class POSSaleCreate(BaseModel):
    items: list[POSItem] = Field(min_length=1)
    payment_method: Literal[
        "Cash",
        "Card",
        "E-wallet",
        "Bank Transfer",
        "QR Payment",
        "Other"
    ]
    amount_tendered: Decimal | None = Field(default=None, gt=0)
    customer_id: PositiveInt | None = None
    reference_number: str | None = None
    notes: str | None = None