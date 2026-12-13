from backend.supabase_client import admin_supabase


def get_loyalty_account(customer_id: int):
    response = (
        admin_supabase.table("customer_loyalty_accounts")
        .select("customer_id, points_balance, created_at, updated_at")
        .eq("customer_id", customer_id)
        .limit(1)
        .execute()
    )

    if response.data:
        account = response.data[0]
    else:
        account = {
            "customer_id": customer_id,
            "points_balance": 0,
            "points_debt": 0,
            "created_at": None,
            "updated_at": None,
        }

    return {
        "account": account,
        "redemption_value": round(account["points_balance"] * 0.10, 2),
    }


def get_loyalty_transactions(customer_id: int):
    response = (
        admin_supabase.table("customer_loyalty_transactions")
        .select("customer_id, points_balance, points_debt, " "created_at, updated_at")
        .eq("customer_id", customer_id)
        .order("created_at", desc=True)
        .limit(50)
        .execute()
    )

    return {
        "count": len(response.data),
        "items": response.data,
    }


def get_staff_customer_loyalty(customer_id: int):
    customer_response = (
        admin_supabase.table("customers")
        .select("id")
        .eq("id", customer_id)
        .limit(1)
        .execute()
    )

    if not customer_response.data:
        raise ValueError("Customer not found.")

    account = get_loyalty_account(customer_id)

    transactions = get_loyalty_transactions(customer_id)

    return {
        "customer_id": customer_id,
        "account": account["account"],
        "redemption_value": account["redemption_value"],
        "transactions": transactions["items"],
    }


def adjust_loyalty_points(
    customer_id: int,
    points_change: int,
    description: str,
):
    if points_change == 0:
        raise ValueError("Points adjustment cannot be zero.")

    customer_response = (
        admin_supabase.table("customers")
        .select("id")
        .eq("id", customer_id)
        .limit(1)
        .execute()
    )

    if not customer_response.data:
        raise ValueError("Customer not found.")

    try:
        admin_supabase.table("customer_loyalty_transactions").insert({
            "customer_id": customer_id,
            "transaction_type": "Adjustment",
            "points_change": points_change,
            "description": description,
        }).execute()
    except Exception as exc:
        raise ValueError(
            "Unable to adjust loyalty points. "
            "Check the available balance and adjustment amount."
        ) from exc

    return get_staff_customer_loyalty(customer_id)