
from fastapi import HTTPException, status
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase


def get_pos_catalog(staff_id: int):
    try:
        # Get the authenticated staff member's assigned location.
        staff_result = (
            admin_supabase.table("staff")
            .select("id, location_id, is_active")
            .eq("id", staff_id)
            .limit(1)
            .execute()
        )

        if not staff_result.data:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff record not found."
            )

        staff = staff_result.data[0]

        if not staff["is_active"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff account is inactive."
            )

        location_id = staff["location_id"]

        if location_id is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account has no assigned store location."
            )

        # Confirm the assigned location is an active store.
        location_result = (
            admin_supabase.table("inventory_locations")
            .select("id, name, code, location_type")
            .eq("id", location_id)
            .eq("is_active", True)
            .eq("location_type", "Store")
            .limit(1)
            .execute()
        )

        if not location_result.data:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your assigned location is not an active store."
            )

        location = location_result.data[0]

        # Retrieve active products.
        products_result = (
            admin_supabase.table("products")
            .select(
                "id, name, slug, description, image_url, "
                "brand_id, department_id"
            )
            .eq("is_active", True)
            .order("name")
            .execute()
        )

        products = products_result.data or []

        if not products:
            return {
                "location": location,
                "products": []
            }

        product_ids = [product["id"] for product in products]

        # Retrieve active variants belonging to those products.
        variants_result = (
            admin_supabase.table("product_variants")
            .select(
                "id, product_id, sku, size, color, material, "
                "price, attributes"
            )
            .in_("product_id", product_ids)
            .eq("is_active", True)
            .order("sku")
            .execute()
        )

        variants = variants_result.data or []

        variant_ids = [variant["id"] for variant in variants]

        # Retrieve stock for this staff member's assigned store.
        stock_rows = []

        if variant_ids:
            stock_result = (
                admin_supabase.table("inventory_stock")
                .select(
                    "variant_id, quantity_on_hand, quantity_reserved"
                )
                .eq("location_id", location_id)
                .in_("variant_id", variant_ids)
                .execute()
            )

            stock_rows = stock_result.data or []

        stock_by_variant = {
            row["variant_id"]: row
            for row in stock_rows
        }

        # Retrieve brand and department names.
        brand_ids = list({
            product["brand_id"]
            for product in products
            if product["brand_id"] is not None
        })

        department_ids = list({
            product["department_id"]
            for product in products
            if product["department_id"] is not None
        })

        brands = {}
        departments = {}

        if brand_ids:
            brand_result = (
                admin_supabase.table("brands")
                .select("id, name")
                .in_("id", brand_ids)
                .execute()
            )

            brands = {
                brand["id"]: brand["name"]
                for brand in (brand_result.data or [])
            }

        if department_ids:
            department_result = (
                admin_supabase.table("departments")
                .select("id, name")
                .in_("id", department_ids)
                .execute()
            )

            departments = {
                department["id"]: department["name"]
                for department in (department_result.data or [])
            }

        # Group variants under their respective products.
        variants_by_product = {}

        for variant in variants:
            stock = stock_by_variant.get(variant["id"], {})

            quantity_on_hand = stock.get("quantity_on_hand", 0)
            quantity_reserved = stock.get("quantity_reserved", 0)

            variant["quantity_on_hand"] = quantity_on_hand
            variant["quantity_reserved"] = quantity_reserved
            variant["available_stock"] = (
                quantity_on_hand - quantity_reserved
            )

            variants_by_product.setdefault(
                variant["product_id"], []
            ).append(variant)

        catalog = []

        for product in products:
            catalog.append({
                **product,
                "brand_name": brands.get(product["brand_id"]),
                "department_name": departments.get(
                    product["department_id"]
                ),
                "variants": variants_by_product.get(
                    product["id"], []
                )
            })

        return {
            "location": location,
            "products": catalog
        }

    except HTTPException:
        raise

    except APIError as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(error),
        )

    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to retrieve POS catalog.",
        )


def create_pos_sale(sale, staff_id: int):
    try:
        # Retrieve the authenticated staff member's assigned location.
        staff_result = (
            admin_supabase.table("staff")
            .select("id, location_id, is_active")
            .eq("id", staff_id)
            .limit(1)
            .execute()
        )

        if not staff_result.data:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff record not found."
            )

        staff = staff_result.data[0]

        if not staff["is_active"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff account is inactive."
            )

        location_id = staff["location_id"]

        if location_id is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account has no assigned store location. Contact an administrator."
            )

        result = admin_supabase.rpc(
            "create_pos_sale",
            {
                "p_staff_id": staff_id,
                "p_location_id": location_id,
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

    except HTTPException:
        raise

    except APIError as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(error),
        )

    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to process POS sale.",
        )
