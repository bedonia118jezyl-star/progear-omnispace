
from fastapi import HTTPException, status
from postgrest.exceptions import APIError

from backend.supabase_client import admin_supabase


def get_pos_catalog(staff_id: int):
    try:
        staff_result = (
            admin_supabase.table("staff")
            .select("id, location_id, role, is_active")
            .eq("id", staff_id)
            .limit(1)
            .execute()
        )
        if not staff_result.data:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff record not found.",
            )

        staff = staff_result.data[0]
        if not staff["is_active"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff account is inactive.",
            )

        if staff["role"] == "Admin":
            location_result = (
                admin_supabase.table("inventory_locations")
                .select("id, name, code, location_type")
                .eq("is_active", True)
                .eq("location_type", "Store")
                .order("name")
                .execute()
            )
            locations = location_result.data or []
        else:
            assigned_location_id = staff["location_id"]
            if assigned_location_id is None:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Your account has no assigned store location.",
                )
            location_result = (
                admin_supabase.table("inventory_locations")
                .select("id, name, code, location_type")
                .eq("id", assigned_location_id)
                .eq("is_active", True)
                .eq("location_type", "Store")
                .limit(1)
                .execute()
            )
            locations = location_result.data or []
            if not locations:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Your assigned location is not an active store.",
                )

        if not locations:
            return {
                "location": None,
                "location_scope": "organization" if staff["role"] == "Admin" else "assigned",
                "locations": [],
                "products": [],
                "stock": [],
            }

        location_ids = [location["id"] for location in locations]
        products_result = (
            admin_supabase.table("products")
            .select("id, name, slug, description, image_url, brand_id, department_id")
            .eq("is_active", True)
            .order("name")
            .execute()
        )
        products = products_result.data or []
        if not products:
            return {
                "location": locations[0],
                "location_scope": "organization" if staff["role"] == "Admin" else "assigned",
                "locations": locations,
                "products": [],
                "stock": [],
            }

        product_ids = [product["id"] for product in products]
        variants_result = (
            admin_supabase.table("product_variants")
            .select("id, product_id, sku, size, color, material, price, attributes, is_active")
            .in_("product_id", product_ids)
            .eq("is_active", True)
            .order("sku")
            .execute()
        )
        variants = variants_result.data or []
        variant_ids = [variant["id"] for variant in variants]

        stock_rows = []
        if variant_ids:
            stock_result = (
                admin_supabase.table("inventory_stock")
                .select("variant_id, location_id, quantity_on_hand, quantity_reserved")
                .in_("location_id", location_ids)
                .in_("variant_id", variant_ids)
                .execute()
            )
            stock_rows = stock_result.data or []

        brand_ids = list({product["brand_id"] for product in products if product["brand_id"] is not None})
        department_ids = list({product["department_id"] for product in products if product["department_id"] is not None})
        brands = {}
        departments = {}
        if brand_ids:
            brand_result = admin_supabase.table("brands").select("id, name").in_("id", brand_ids).execute()
            brands = {brand["id"]: brand["name"] for brand in (brand_result.data or [])}
        if department_ids:
            department_result = admin_supabase.table("departments").select("id, name").in_("id", department_ids).execute()
            departments = {department["id"]: department["name"] for department in (department_result.data or [])}

        variants_by_product = {}
        for variant in variants:
            variants_by_product.setdefault(variant["product_id"], []).append(variant)

        catalog = []
        for product in products:
            product_variants = variants_by_product.get(product["id"], [])
            brand_name = brands.get(product["brand_id"])
            catalog.append({
                **product,
                "brand_name": brand_name,
                "brands": {"name": brand_name} if brand_name else None,
                "department_name": departments.get(product["department_id"]),
                "product_variants": product_variants,
                "variants": product_variants,
            })

        return {
            "location": locations[0],
            "location_scope": "organization" if staff["role"] == "Admin" else "assigned",
            "locations": locations,
            "products": catalog,
            "stock": stock_rows,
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
            .select("id, location_id, role, is_active")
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

        if staff["role"] == "Admin":
            location_id = sale.location_id
        else:
            assigned_location_id = staff["location_id"]
            if assigned_location_id is None:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Your account has no assigned store location. Contact an administrator.",
                )
            if sale.location_id != assigned_location_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You may only process sales at your assigned store location.",
                )
            location_id = assigned_location_id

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
