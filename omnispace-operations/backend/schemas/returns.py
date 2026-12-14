from decimal import Decimal
from typing import Literal

from pydantic import (
    BaseModel,
    Field,
    PositiveInt,
    model_validator
)


class ReturnItemCreate(BaseModel):
    sale_item_id: PositiveInt
    quantity: PositiveInt


class ReturnRequestCreate(BaseModel):
    sale_id: PositiveInt
    items: list[ReturnItemCreate] = Field(min_length=1, max_length=100)
    reason: Literal[
        "Damaged",
        "Defective",
        "Wrong Item",
        "Missing Parts",
        "Not as Described",
        "Changed Mind",
        "Other"
    ] | None = None
    notes: str | None = Field(default=None, max_length=1000)


class ReturnReject(BaseModel):
    reason: str = Field(min_length=1, max_length=500)


class RefundProcess(BaseModel):
    payment_transaction_id: PositiveInt
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    refund_method: Literal[
        "Cash",
        "Card",
        "E-wallet",
        "Bank Transfer",
        "QR Payment",
        "Over-the-Counter",
        "Other"
    ]
    reference_number: str | None = Field(default=None, max_length=255)
    notes: str | None = Field(default=None, max_length=1000)


class ReturnDisposition(BaseModel):
    condition: str = Field(min_length=1, max_length=100)
    restock: bool
    location_id: PositiveInt | None = None

    @model_validator(mode="after")
    def validate_restock_location(self):
        if self.restock and self.location_id is None:
            raise ValueError(
                "A destination location is required when restocking."
            )

        if not self.restock and self.location_id is not None:
            raise ValueError(
                "A destination location must not be provided "
                "when the item is not being restocked."
            )

        return self



class ReturnReceiptCreate(BaseModel):
    location_id: PositiveInt
    receipt_number: str = Field(min_length=1, max_length=100)
    return_channel: Literal[
        "In-Store Drop-Off",
        "Courier Return",
        "Return-to-Sender"
    ]
    tracking_number: str | None = Field(default=None, max_length=255)
    notes: str | None = Field(default=None, max_length=1000)


class ReturnInspectionCreate(BaseModel):
    grade: Literal["A", "B", "C"]

    responsibility: Literal[
        "Manufacturing Defect",
        "Courier Damage",
        "Seller Damage",
        "Buyer Damage",
        "Change of Mind",
        "Undetermined"
    ]

    return_eligibility: Literal[
        "Eligible",
        "Rejected",
        "Requires Manager Review"
    ]

    findings: str = Field(min_length=1, max_length=2000)
    evidence_urls: list[str] = Field(default_factory=list, max_length=20)
    violates_return_conditions: bool = False


class ReturnDispositionProcess(BaseModel):
    disposition_type: Literal[
        "Sellable",
        "Open-Box Clearance",
        "Rework",
        "Return to Vendor",
        "Write-Off",
        "Scrap",
        "Courier Damage Claim",
        "Quarantine"
    ]

    location_id: PositiveInt | None = None
    markdown_percentage: Decimal | None = Field(
        default=None,
        ge=0,
        le=100,
        max_digits=5,
        decimal_places=2
    )
    reason: str | None = Field(default=None, max_length=1000)




from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field


class SupplierReturnClaimCreate(BaseModel):
    disposition_id: int
    supplier_id: int
    claim_type: Literal["Replacement", "Credit Memo"]
    claim_amount: Decimal | None = Field(default=None, gt=0)


class SupplierReturnClaimDecision(BaseModel):
    approved: bool
    resolution_notes: str | None = None


class SupplierReturnClaimResolve(BaseModel):
    resolution_notes: str = Field(min_length=1)
