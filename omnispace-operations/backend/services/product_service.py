import logging

from fastapi import HTTPException, status
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase
from backend.schemas.product import ProductCreate, ProductUpdate
from backend.schemas.product_import import ProductBulkImport


logger = logging.getLogger(__name__)


def attach_product_rating_summaries(products: list):
    if not products:
        return products

    rating_data = {}

    for product in products:
        response = (
            admin_supabase.table("product_reviews")
            .select("rating")
            .eq("product_id", product["id"])
            .eq("status", "Approved")
            .execute()
        )

        ratings = [item["rating"] for item in response.data]

        rating_data[product["id"]] = {
            "average_rating": (
                round(sum(ratings) / len(ratings), 2)
                if ratings else 0
            ),
            "total_reviews": len(ratings),
        }

    for product in products:
        product.update(rating_data[product["id"]])

    return products


def get_active_products(
    department_id=None,
    classification_id=None,
    activity_id=None,
    brand_id=None,
    audience=None,
    size=None,
    color=None,
    min_price=None,
    max_price=None,
    search=None,
    sort="name_asc",
    offset=0,
    page_size=24,
    available_only=False,
):
    try:
        # Retrieve active products and their catalog relationships.
        response = (
            admin_supabase.table("products")
            .select(
                "*, "
                "departments(*), "
                "brands(*), "
                "product_variants(*), "
                "product_audiences(*), "
                "product_activities(activity_id)"
            )
            .eq("is_active", True)
            .order("name")
            .execute()
        )

        products = response.data

        # Filter by department.
        if department_id is not None:
            products = [
                p for p in products
                if p["department_id"] == department_id
            ]

        # Filter by brand.
        if brand_id is not None:
            products = [
                p for p in products
                if p["brand_id"] == brand_id
            ]

        # Filter by activity.
        if activity_id is not None:
            products = [
                p for p in products
                if activity_id in [
                    a["activity_id"]
                    for a in p.get("product_activities", [])
                ]
            ]

        # Filter by sport classification.
        if classification_id is not None:
            activity_response = (
                admin_supabase.table("activity_classification_map")
                .select("activity_id")
                .eq("classification_id", classification_id)
                .execute()
            )

            classification_activity_ids = {
                item["activity_id"]
                for item in activity_response.data
            }

            products = [
                p for p in products
                if any(
                    a["activity_id"] in classification_activity_ids
                    for a in p.get("product_activities", [])
                )
            ]

        # Filter by audience.
        if audience:
            products = [
                p for p in products
                if audience in [
                    a["audience"]
                    for a in p.get("product_audiences", [])
                ]
            ]

        # Keep inactive variants out of the customer catalog and apply
        # variant filters before deriving product availability and price.
        filtered_products = []

        for product in products:
            variants = [
                v for v in product.get("product_variants", [])
                if v.get("is_active", True)
            ]

            if size:
                variants = [
                    v for v in variants
                    if (v.get("size") or "").lower() == size.lower()
                ]

            if color:
                variants = [
                    v for v in variants
                    if (v.get("color") or "").lower() == color.lower()
                ]

            if min_price is not None:
                variants = [
                    v for v in variants
                    if float(v["price"]) >= min_price
                ]

            if max_price is not None:
                variants = [
                    v for v in variants
                    if float(v["price"]) <= max_price
                ]

            product["product_variants"] = variants

            if (
                size or color
                or min_price is not None
                or max_price is not None
            ):
                if not variants:
                    continue

                product["product_variants"] = variants

            filtered_products.append(product)

        products = [
            product for product in filtered_products
            if product.get("product_variants")
        ]

        # The location ledger is authoritative; product_variants.stock_quantity
        # is a legacy aggregate and can be stale after location-based movements.
        variant_ids = [
            variant["id"]
            for product in products
            for variant in product.get("product_variants", [])
        ]
        stock_by_variant = {}
        if variant_ids:
            stock_response = (
                admin_supabase.table("inventory_stock")
                .select("variant_id, quantity_on_hand, quantity_reserved")
                .in_("variant_id", variant_ids)
                .execute()
            )
            for row in stock_response.data or []:
                stock_by_variant[row["variant_id"]] = (
                    stock_by_variant.get(row["variant_id"], 0)
                    + max(0, row["quantity_on_hand"] - row["quantity_reserved"])
                )
        for product in products:
            for variant in product.get("product_variants", []):
                variant["available"] = stock_by_variant.get(variant["id"], 0) > 0
            if available_only:
                product["product_variants"] = [
                    variant for variant in product.get("product_variants", [])
                    if variant["available"]
                ]
        if available_only:
            products = [p for p in products if p.get("product_variants")]

        # Search by product name, description, brand, and SKU.
        if search and search.strip():
            search_term = search.strip().casefold()

            products = [
                p for p in products
                if (
                    search_term in p["name"].casefold()
                    or search_term in (p.get("description") or "").casefold()
                    or search_term in (
                        p.get("brands", {}).get("name") or ""
                    ).casefold()
                    or any(
                        search_term in (v.get("sku") or "").casefold()
                    for v in p.get("product_variants", [])
                )
             )
        ]

        def lowest_price(product):
            prices = [float(v["price"]) for v in product.get("product_variants", [])]
            return min(prices) if prices else float("inf")

        if sort == "price_asc":
            products.sort(key=lambda p: (lowest_price(p), p.get("name", "").casefold()))
        elif sort == "price_desc":
            products.sort(key=lambda p: (-lowest_price(p), p.get("name", "").casefold()))
        elif sort == "newest":
            products.sort(key=lambda p: p.get("created_at") or "", reverse=True)
        else:
            products.sort(key=lambda p: p.get("name", "").casefold())

        return products[offset:offset + page_size]

    except Exception:
        logger.exception("Product listing failed")

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to retrieve products."
        )


def get_active_product(product_id: int):
    try:
        response = (
            admin_supabase.table("products")
            .select(
                "*, "
                "departments(*), "
                "brands(*), "
                "product_variants(*), "
                "product_audiences(*), "
                "product_activities(activity_id)"
            )
            .eq("id", product_id)
            .eq("is_active", True)
            .limit(1)
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=404,
                detail="Product not found."
            )

        product = response.data[0]

        product["product_variants"] = [
            variant for variant in product.get("product_variants", [])
            if variant.get("is_active", True)
        ]
        variant_ids = [variant["id"] for variant in product["product_variants"]]
        if variant_ids:
            stock_response = (
                admin_supabase.table("inventory_stock")
                .select("variant_id, quantity_on_hand, quantity_reserved")
                .in_("variant_id", variant_ids)
                .execute()
            )
            stock_by_variant = {}
            for row in stock_response.data or []:
                stock_by_variant[row["variant_id"]] = (
                    stock_by_variant.get(row["variant_id"], 0)
                    + max(0, row["quantity_on_hand"] - row["quantity_reserved"])
                )
            for variant in product["product_variants"]:
                variant["available"] = stock_by_variant.get(variant["id"], 0) > 0

        product = attach_product_rating_summaries([product])[0]
        logger.info(
            "Product %s ratings: average=%s, reviews=%s",
            product["id"],
            product["average_rating"],
            product["total_reviews"],
        )
        return product

    except HTTPException:
        raise
    except Exception:
        logger.exception("Product retrieval failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve product."
        )


def create_product(product: ProductCreate):
    try:
        product_data = product.model_dump(mode="json")

        params = {
            "p_department_id": product_data["department_id"],
            "p_brand_id": product_data["brand_id"],
            "p_name": product_data["name"],
            "p_slug": product_data["slug"],
            "p_description": product_data["description"],
            "p_image_url": product_data["image_url"],
            "p_audiences": product_data["audiences"],
            "p_activity_ids": product_data["activity_ids"],
            "p_variants": product_data["variants"],
        }

        response = (
            admin_supabase.rpc("create_product", params)
            .execute()
        )

        return {
            "message": "Product created successfully.",
            "product_id": response.data
        }

    except Exception:
        logger.exception("Product creation failed")

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to create product."
        )


def update_product(product_id: int, product: ProductUpdate):
    try:
        product_data = product.model_dump(
            exclude_unset=True,
            mode="json"
        )

        product_fields = {
            key: value
            for key, value in product_data.items()
            if key not in ("audiences", "activity_ids", "variants")
        }

        params = {
            "p_product_id": product_id,
            "p_product_fields": product_fields,
            "p_audiences": product_data.get("audiences"),
            "p_activity_ids": product_data.get("activity_ids"),
            "p_variants": product_data.get("variants"),
        }

        response = (
            admin_supabase.rpc("update_product", params)
            .execute()
        )

        return {
            "message": "Product updated successfully.",
            "product_id": response.data
        }

    except APIError:
        logger.exception("Product update validation failed")

        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid product update. Check the supplied values."
        )

    except Exception:
        logger.exception("Product update failed")

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to update product."
        )


def bulk_create_products(import_data: ProductBulkImport):
    try:
        products_data = [
            product.model_dump(mode="json")
            for product in import_data.products
        ]

        response = (
            admin_supabase.rpc(
                "bulk_create_products",
                {"p_products": products_data}
            )
            .execute()
        )

        return response.data

    except APIError:
        logger.exception("Bulk product import validation failed")
        raise HTTPException(
            status_code=400,
            detail="Product import failed. Check the supplied product data."
        )

    except Exception:
        logger.exception("Bulk product import failed")
        raise HTTPException(
            status_code=500,
            detail="Unable to import products."
        )
