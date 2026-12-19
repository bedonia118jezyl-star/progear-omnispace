"""Render the reviewed CSV candidate as one guarded transactional SQL import."""

from __future__ import annotations

import csv
import hashlib
import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
OPS = REPO / "omnispace-operations"
PACKAGE = OPS / "supabase/initialization/h09a-staging-20261219-v2"
OUT = PACKAGE / "apply_master_data_transaction.sql"

TABLE_COLUMNS = {
    "departments": ["id", "name", "slug", "description", "created_at"],
    "brands": ["id", "name", "created_at"],
    "activity_classifications": ["id", "name", "slug"],
    "activities": ["id", "name", "slug"],
    "activity_classification_map": ["activity_id", "classification_id"],
    "inventory_locations": ["id", "name", "code", "location_type", "address", "is_active", "created_at"],
    "products": ["id", "department_id", "brand_id", "name", "slug", "description", "is_active", "created_at", "updated_at"],
    "product_activities": ["product_id", "activity_id"],
    "product_audiences": ["product_id", "audience"],
    "product_variants": ["id", "product_id", "sku", "size", "color", "material", "price", "is_active", "created_at", "attributes"],
    "suppliers": ["id", "name", "contact_person", "phone", "email", "address", "is_active", "created_at"],
    "business_settings": ["id", "currency_code", "delivery_fee", "tax_rate", "is_active", "updated_at"],
}
NUMERIC = {"id", "department_id", "brand_id", "activity_id", "classification_id", "product_id", "price"}
BOOLEAN = {"is_active"}
JSON_FIELDS = {"attributes"}
INSERT_ORDER = [
    "departments", "brands", "activity_classifications", "activities",
    "activity_classification_map", "inventory_locations", "products",
    "product_activities", "product_audiences", "product_variants",
    "suppliers", "business_settings",
]
OPERATIONS = [
    "courier_damage_claims", "customer_loyalty_transactions", "customer_wishlists",
    "discount_redemption_brands", "discount_redemption_departments", "discount_redemption_products",
    "discount_redemptions", "inventory_cost_layers", "inventory_movements",
    "inventory_reservations", "inventory_stock", "order_cancellations",
    "order_fulfillment_history", "order_fulfillments", "payment_transactions",
    "product_reviews", "purchase_items", "purchase_receipt_items", "purchase_receipts",
    "purchases", "refund_transactions", "return_condition_inventory_stock",
    "return_disposition_ledger", "return_dispositions", "return_inspections",
    "return_item_cost_layer_restorations", "return_items", "return_receipt_items",
    "return_receipts", "returns", "sale_item_cost_layers", "sale_items", "sales",
    "supplier_return_claims",
]


def q(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def literal(column: str, value: str) -> str:
    if value == "":
        return "NULL"
    if column in BOOLEAN:
        return "TRUE" if value.lower() in {"t", "true", "1"} else "FALSE"
    if column in NUMERIC:
        return value
    if column in JSON_FIELDS:
        return q(value) + "::jsonb"
    return q(value)


def read_rows(table: str) -> list[dict[str, str]]:
    path = PACKAGE / f"{table}.csv"
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest().upper()


def main() -> None:
    manifest_path = PACKAGE / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for filename, expected in manifest["files_sha256"].items():
        if digest(PACKAGE / filename) != expected.upper():
            raise SystemExit(f"Candidate checksum mismatch: {filename}")

    chunks = [
        "-- H09A derived master-data import; target verified in Supabase dashboard: wdhtqcsfprttjfidvyzq",
        "-- Single PostgreSQL transaction. No Auth/staff/audit writes, no stock balances, no images, no sync access.",
        "BEGIN;",
        "SET LOCAL lock_timeout = '5s';",
        "SET LOCAL statement_timeout = '10min';",
        "SET LOCAL TIME ZONE 'Asia/Manila';",
    ]
    rows_by_table = {table: read_rows(table) for table in INSERT_ORDER}
    for table in INSERT_ORDER:
        columns = TABLE_COLUMNS[table]
        column_sql = ",".join(f'"{column}"' for column in columns)
        chunks.append(f"CREATE TEMP TABLE h09a_{table} ON COMMIT DROP AS SELECT {column_sql} FROM public.{table} WITH NO DATA;")
        row_sql = []
        for row in rows_by_table[table]:
            vals = ",".join(literal(column, row.get(column, "")) for column in columns)
            row_sql.append(f"({vals})")
        chunks.append(f"INSERT INTO pg_temp.h09a_{table} ({column_sql}) VALUES\n  " + ",\n  ".join(row_sql) + ";")

    chunks.append("UPDATE pg_temp.h09a_products SET updated_at=now();")
    chunks.append("UPDATE pg_temp.h09a_business_settings SET updated_at=now();")
    chunks.append("""DO $preflight$
DECLARE v_table text; v_count bigint;
BEGIN
  IF (SELECT count(*) FROM public.departments) <> 8
     OR (SELECT count(*) FROM public.inventory_locations) <> 2
     OR (SELECT count(*) FROM public.activity_classifications) <> 6
     OR (SELECT count(*) FROM public.activities) <> 46
     OR (SELECT count(*) FROM public.activity_classification_map) <> 47
     OR (SELECT count(*) FROM public.brands) <> 0
     OR (SELECT count(*) FROM public.products) <> 0
     OR (SELECT count(*) FROM public.product_activities) <> 0
     OR (SELECT count(*) FROM public.product_audiences) <> 0
     OR (SELECT count(*) FROM public.product_variants) <> 0
     OR (SELECT count(*) FROM public.suppliers) <> 0
     OR (SELECT count(*) FROM public.business_settings) <> 0
     OR (SELECT count(*) FROM public.inventory_stock) <> 0 THEN
    RAISE EXCEPTION 'H09A master-data preflight differs from the verified staging baseline.';
  END IF;
  IF (SELECT count(*) FROM auth.users) <> 1
     OR (SELECT count(*) FROM public.staff) <> 1
     OR (SELECT count(*) FROM public.staff WHERE role='Admin' AND is_active AND location_id IS NULL AND auth_user_id IS NOT NULL) <> 1
     OR EXISTS (SELECT 1 FROM public.customers)
     OR EXISTS (SELECT 1 FROM omnispace_sync.allowed_user) THEN
    RAISE EXCEPTION 'Admin/Auth/customer/sync identity preflight failed; no account rows may be changed.';
  END IF;
  IF EXISTS (SELECT id,name,slug FROM public.activities EXCEPT SELECT id,name,slug FROM pg_temp.h09a_activities WHERE id <= 46)
     OR EXISTS (SELECT id,name,slug FROM pg_temp.h09a_activities WHERE id <= 46 EXCEPT SELECT id,name,slug FROM public.activities)
     OR EXISTS (SELECT activity_id,classification_id FROM public.activity_classification_map EXCEPT SELECT activity_id,classification_id FROM pg_temp.h09a_activity_classification_map WHERE activity_id <= 46)
     OR EXISTS (SELECT activity_id,classification_id FROM pg_temp.h09a_activity_classification_map WHERE activity_id <= 46 EXCEPT SELECT activity_id,classification_id FROM public.activity_classification_map) THEN
    RAISE EXCEPTION 'Migration-seeded activities or mappings differ from the approved source subset.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_temp.h09a_departments d LEFT JOIN public.departments p USING (id) WHERE p.id IS NULL OR p.name IS DISTINCT FROM d.name OR p.slug IS DISTINCT FROM d.slug OR coalesce(p.description,'') IS DISTINCT FROM coalesce(d.description,''))
     OR EXISTS (SELECT 1 FROM pg_temp.h09a_inventory_locations d LEFT JOIN public.inventory_locations p USING (id) WHERE p.id IS NULL OR p.name IS DISTINCT FROM d.name OR p.code IS DISTINCT FROM d.code OR p.location_type IS DISTINCT FROM d.location_type OR coalesce(p.address,'') IS DISTINCT FROM coalesce(d.address,'') OR p.is_active IS DISTINCT FROM d.is_active) THEN
    RAISE EXCEPTION 'Migration-seeded departments or locations conflict with the approved source.';
  END IF;
  FOREACH v_table IN ARRAY ARRAY[""" + ",".join(q(name) for name in OPERATIONS) + """] LOOP
    IF to_regclass(format('public.%I',v_table)) IS NULL THEN
      RAISE EXCEPTION 'Required operational table % is missing.',v_table;
    END IF;
    EXECUTE format('SELECT count(*) FROM public.%I',v_table) INTO v_count;
    IF v_count <> 0 THEN RAISE EXCEPTION 'Operational table % is not empty.',v_table; END IF;
  END LOOP;
END
$preflight$;""")

    for table in INSERT_ORDER:
        columns = TABLE_COLUMNS[table]
        column_sql = ",".join(f'"{column}"' for column in columns)
        chunks.append(f"INSERT INTO public.{table} ({column_sql}) SELECT {column_sql} FROM pg_temp.h09a_{table} ON CONFLICT DO NOTHING;")

    chunks.append("""DO $acceptance$
DECLARE v_table text; v_columns text; v_mismatch boolean;
BEGIN
  FOR v_table,v_columns IN SELECT * FROM (VALUES
    ('departments','id,name,slug,coalesce(description,'''')'),
    ('brands','id,name,created_at'),
    ('activity_classifications','id,name,slug'),('activities','id,name,slug'),
    ('activity_classification_map','activity_id,classification_id'),
    ('inventory_locations','id,name,code,location_type,coalesce(address,'''') ,is_active'),
    ('products','id,department_id,brand_id,name,slug,description,is_active'),
    ('product_activities','product_id,activity_id'),('product_audiences','product_id,audience'),
    ('product_variants','id,product_id,sku,size,color,material,price,is_active,attributes'),
    ('suppliers','id,name,contact_person,phone,email,address,is_active'),
    ('business_settings','id,currency_code,delivery_fee,tax_rate,is_active')
  ) x(table_name,column_names) LOOP
    EXECUTE format('SELECT EXISTS (SELECT %1$s FROM pg_temp.h09a_%2$I EXCEPT SELECT %1$s FROM public.%2$I) OR EXISTS (SELECT %1$s FROM public.%2$I EXCEPT SELECT %1$s FROM pg_temp.h09a_%2$I)',v_columns,v_table) INTO v_mismatch;
    IF v_mismatch THEN RAISE EXCEPTION 'Post-import exact-set comparison failed for %; transaction will roll back.',v_table; END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.products WHERE is_active) <> 203
     OR (SELECT count(*) FROM public.product_variants WHERE is_active) <> 833
     OR (SELECT count(*) FROM public.inventory_stock) <> 1666
     OR EXISTS (SELECT 1 FROM public.inventory_stock WHERE quantity_on_hand<>0 OR quantity_reserved<>0)
     OR EXISTS (SELECT 1 FROM public.product_variants WHERE stock_quantity<>0)
     OR EXISTS (SELECT 1 FROM public.products WHERE image_url IS NOT NULL)
     OR (SELECT count(*) FROM public.business_settings WHERE is_active AND currency_code='PHP' AND tax_rate=0.12 AND delivery_fee=100) <> 1
     OR (SELECT count(*) FROM auth.users) <> 1
     OR (SELECT count(*) FROM public.staff) <> 1
     OR EXISTS (SELECT 1 FROM public.customers)
     OR EXISTS (SELECT 1 FROM omnispace_sync.allowed_user) THEN
    RAISE EXCEPTION 'H09A post-import acceptance failed; transaction will roll back.';
  END IF;
END
$acceptance$;""")

    for table in ["departments", "brands", "activity_classifications", "activities", "inventory_locations", "products", "product_variants", "suppliers", "business_settings"]:
        chunks.append(f"SELECT setval(pg_get_serial_sequence('public.{table}','id'),coalesce((SELECT max(id) FROM public.{table}),1),true);")
    chunks.extend(["COMMIT;", "-- PASS means the complete import and acceptance checks committed atomically."])
    OUT.write_text("\n\n".join(chunks) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps({"sql": str(OUT), "bytes": OUT.stat().st_size, "sha256": digest(OUT), "tables": len(INSERT_ORDER), "source_rows": sum(len(rows) for rows in rows_by_table.values())}))


if __name__ == "__main__":
    main()
