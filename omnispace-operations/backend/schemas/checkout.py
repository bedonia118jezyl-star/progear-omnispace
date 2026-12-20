
from typing import Literal

from pydantic import BaseModel, Field, PositiveInt


class CheckoutItem(BaseModel):
    variant_id: PositiveInt
    quantity: PositiveInt


class CheckoutRequest(BaseModel):
    items: list[CheckoutItem] = Field(min_length=1, max_length=100)

    fulfillment_method: Literal[
        "Delivery",
        "Click & Collect"
    ]

    payment_method: Literal[
        "E-wallet",
        "Card",
        "Bank Transfer",
        "QR Payment",
        "Over-the-Counter",
        "COD",
        "Cash"
    ]

    shipping_address: str | None = Field(
        default=None,
        max_length=1000
    )

    discount_code_id: PositiveInt | None = None

# The new checkout is reviewed before confirmation. Legacy checkout stays compatible.
from uuid import UUID
from typing import Any

class CheckoutQuoteRequest(CheckoutRequest):
    discount_code: str | None = Field(default=None,max_length=100)

class CheckoutConfirmRequest(CheckoutQuoteRequest):
    attempt_id: UUID
    expected: dict[str, Any]
