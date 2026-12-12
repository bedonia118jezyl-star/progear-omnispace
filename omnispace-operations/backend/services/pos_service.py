from fastapi import HTTPException
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase


def create_pos_sale(sale, staff_id: int):
    try:
        result = admin_supabase.rpc(
            "create_pos_sale",
            {
                "p_staff_id": staff_id,
                "p_location_id": 2,
                "p_items": [
                    item.model_dump()
                    for item in sale.items
                ],
                "p_payment_method": sale.payment_method,
                "p_amount_tendered": (
                    str(sale.amount_tendered)
                    if sale.amount_tendered is not None
                    else None
                ),
                "p_customer_id": sale.customer_id,
                "p_reference_number": sale.reference_number,
                "p_notes": sale.notes,
            },
        ).execute()

        return result.data

    except APIError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error),
        )

    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail="Unable to process POS sale.",
        )