from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class BusinessSettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    currency_code: Literal["PHP"] = "PHP"
    delivery_fee: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    tax_rate: Decimal = Field(ge=0, le=1, max_digits=5, decimal_places=4)
