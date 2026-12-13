from fastapi import HTTPException, status
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase
from datetime import datetime, timezone




def submit_review(customer_id: int, review_data: dict):
    try:
        response = (
            admin_supabase.table("product_reviews")
            .insert(
                {
                    "customer_id": customer_id,
                    "product_id": review_data["product_id"],
                    "sale_item_id": review_data["sale_item_id"],
                    "rating": review_data["rating"],
                    "review_text": review_data.get("review_text"),
                    "status": "Pending",
                }
            )
            .execute()
        )

        return {
            "message": "Product review submitted for moderation.",
            "review": response.data[0],
        }

    except APIError as error:
        if "product_reviews_customer_product_key" in str(error):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="You have already reviewed this product.",
            )

        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to submit product review.",
        )


def get_product_reviews(product_id: int):
    response = (
        admin_supabase.table("product_reviews")
        .select("id, product_id, rating, review_text, created_at")
        .eq("product_id", product_id)
        .eq("status", "Approved")
        .order("created_at", desc=True)
        .execute()
    )

    return {"count": len(response.data), "items": response.data}


def get_customer_reviews(customer_id: int):
    response = (
        admin_supabase.table("product_reviews")
        .select("*")
        .eq("customer_id", customer_id)
        .order("created_at", desc=True)
        .execute()
    )

    return {"count": len(response.data), "items": response.data}


def update_review(customer_id: int, review_id: int, review_data: dict):
    updates = {key: value for key, value in review_data.items() if value is not None}

    if not updates:
        raise HTTPException(status_code=400, detail="No review changes provided.")

    try:
        response = (
            admin_supabase.table("product_reviews")
            .update(updates)
            .eq("id", review_id)
            .eq("customer_id", customer_id)
            .eq("status", "Pending")
            .execute()
        )

        if not response.data:
            raise HTTPException(status_code=404, detail="Pending review not found.")

        return {"message": "Review updated successfully.", "review": response.data[0]}

    except APIError:
        raise HTTPException(status_code=400, detail="Unable to update review.")


def delete_review(customer_id: int, review_id: int):
    response = (
        admin_supabase.table("product_reviews")
        .delete()
        .eq("id", review_id)
        .eq("customer_id", customer_id)
        .execute()
    )

    if not response.data:
        raise HTTPException(status_code=404, detail="Review not found.")

    return {"message": "Review deleted successfully."}



def get_product_rating_summary(product_id: int):
    response = (
        admin_supabase.table("product_reviews")
        .select("rating")
        .eq("product_id", product_id)
        .eq("status", "Approved")
        .execute()
    )

    ratings = [item["rating"] for item in response.data]
    total_reviews = len(ratings)

    distribution = {
        str(star): ratings.count(star)
        for star in range(1, 6)
    }

    average_rating = (
        round(sum(ratings) / total_reviews, 2)
        if total_reviews > 0
        else 0
    )

    return {
        "product_id": product_id,
        "average_rating": average_rating,
        "total_reviews": total_reviews,
        "rating_distribution": distribution
    }




def get_pending_reviews():
    response = (
        admin_supabase.table("product_reviews")
        .select(
            "id, customer_id, product_id, sale_item_id, "
            "rating, review_text, created_at"
        )
        .eq("status", "Pending")
        .order("created_at", desc=False)
        .execute()
    )

    return {
        "count": len(response.data),
        "items": response.data,
    }


def moderate_review(review_id: int, decision: str):
    if decision not in {"Approved", "Rejected"}:
        raise HTTPException(
            status_code=400,
            detail="Invalid moderation decision.",
        )

    response = (
        admin_supabase.table("product_reviews")
        .update({
            "status": decision,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })
        .eq("id", review_id)
        .eq("status", "Pending")
        .execute()
    )

    if not response.data:
        raise HTTPException(
            status_code=404,
            detail="Pending review not found.",
        )

    return {
        "message": f"Review {decision.lower()} successfully.",
        "review": response.data[0],
    }