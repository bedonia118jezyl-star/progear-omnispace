#!/usr/bin/env python3
"""Validate the frozen, master-only ProGear initialization bundle.

This checker never connects to a database. It verifies file checksums, source
row counts, keys, references, and that stock/image fields and operational data
were not included in the import files.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
from pathlib import Path
from typing import Any


EXPECTED_COUNTS = {
    "departments": 8,
    "brands": 34,
    "activity_classifications": 6,
    "activities": 48,
    "activity_classification_map": 49,
    "products": 203,
    "product_activities": 348,
    "product_audiences": 285,
    "product_variants": 833,
    "suppliers": 6,
    "inventory_locations": 2,
    "business_settings": 1,
}
EXPECTED_ACTIVE_PRODUCTS = 203
EXPECTED_ACTIVE_VARIANTS = 833
EXPECTED_FILES = {f"{name}.csv" for name in EXPECTED_COUNTS} | {
    "manifest.json",
    "README.md",
    "load_master_data_local.psql",
    "validate_master_data_after_load.sql",
}


class BundleError(ValueError):
    pass


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest().upper()


def read_csv(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if not reader.fieldnames:
            raise BundleError(f"{path.name}: missing CSV header")
        rows = list(reader)
        if any(None in row for row in rows):
            raise BundleError(f"{path.name}: row has extra CSV fields")
        return list(reader.fieldnames), rows


def require_columns(name: str, header: list[str], required: set[str]) -> None:
    missing = required - set(header)
    if missing:
        raise BundleError(f"{name}: required columns absent")


def int_field(row: dict[str, str], field: str, file_name: str) -> int:
    try:
        return int(row[field])
    except (KeyError, TypeError, ValueError) as exc:
        raise BundleError(f"{file_name}: invalid {field}") from exc


def is_true(value: str) -> bool:
    return value.strip().lower() in {"true", "t", "1"}


def unique(rows: list[dict[str, str]], field: str, file_name: str) -> set[str]:
    values = [row.get(field, "") for row in rows]
    if any(not value for value in values) or len(values) != len(set(values)):
        raise BundleError(f"{file_name}: blank or duplicate {field}")
    return set(values)


def check_equal_columns(
    name: str,
    rows: list[dict[str, str]],
    source_rows: list[dict[str, str]],
    columns: tuple[str, ...],
) -> None:
    """Compare staged table rows as multisets without displaying row values."""
    expected = sorted(tuple(row.get(column, "") for column in columns) for row in source_rows)
    actual = sorted(tuple(row.get(column, "") for column in columns) for row in rows)
    if expected != actual:
        raise BundleError(f"{name}: normalized data differs from source manifest")


def load_and_validate(directory: Path) -> dict[str, Any]:
    manifest_path = directory / "manifest.json"
    if not manifest_path.is_file():
        raise BundleError("manifest.json is missing")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("format_version") != 1:
        raise BundleError("Unsupported bundle manifest version")
    actual_files = {path.name for path in directory.iterdir() if path.is_file()}
    if actual_files != EXPECTED_FILES:
        raise BundleError("Bundle contains missing or unapproved files")

    expected_sha = manifest.get("files_sha256", {})
    if set(expected_sha) != EXPECTED_FILES - {"manifest.json"}:
        raise BundleError("Manifest file inventory does not match bundle contents")

    tables: dict[str, list[dict[str, str]]] = {}
    headers: dict[str, list[str]] = {}
    for table, expected_count in EXPECTED_COUNTS.items():
        file_name = f"{table}.csv"
        path = directory / file_name
        if sha256(path) != expected_sha.get(file_name):
            raise BundleError(f"{file_name}: SHA-256 does not match manifest")
        header, rows = read_csv(path)
        if len(rows) != expected_count or manifest.get("tables", {}).get(table, {}).get("row_count") != expected_count:
            raise BundleError(f"{file_name}: row count differs from the verified snapshot")
        headers[table] = header
        tables[table] = rows

    if manifest.get("source", {}).get("sha256") != "41A9D88CC24601E666B90738540B31A61A45513292862AE51CA8628AB7EDAB81":
        raise BundleError("Source archive checksum is not the locally verified snapshot")

    # These columns are intentionally omitted: stock is initialized separately
    # from approved opening-balance evidence, and production storage URLs are
    # not copied into a replacement environment.
    if "stock_quantity" in headers["product_variants"]:
        raise BundleError("Product variants must not import stock_quantity")
    if "image_url" in headers["products"]:
        raise BundleError("Production image URLs must not be imported")

    departments = tables["departments"]
    brands = tables["brands"]
    classes = tables["activity_classifications"]
    activities = tables["activities"]
    class_map = tables["activity_classification_map"]
    products = tables["products"]
    product_activities = tables["product_activities"]
    audiences = tables["product_audiences"]
    variants = tables["product_variants"]
    locations = tables["inventory_locations"]
    settings = tables["business_settings"]
    suppliers = tables["suppliers"]

    require_columns("departments.csv", headers["departments"], {"id", "name", "slug"})
    require_columns("brands.csv", headers["brands"], {"id", "name"})
    require_columns("activity_classifications.csv", headers["activity_classifications"], {"id", "name", "slug"})
    require_columns("activities.csv", headers["activities"], {"id", "name", "slug"})
    require_columns("activity_classification_map.csv", headers["activity_classification_map"], {"activity_id", "classification_id"})
    require_columns("products.csv", headers["products"], {"id", "department_id", "brand_id", "name", "slug", "is_active"})
    require_columns("product_activities.csv", headers["product_activities"], {"product_id", "activity_id"})
    require_columns("product_audiences.csv", headers["product_audiences"], {"product_id", "audience"})
    require_columns("product_variants.csv", headers["product_variants"], {"id", "product_id", "sku", "price", "is_active", "attributes"})
    require_columns("suppliers.csv", headers["suppliers"], {"id", "name", "is_active"})
    require_columns("inventory_locations.csv", headers["inventory_locations"], {"id", "name", "code", "location_type", "is_active"})
    require_columns("business_settings.csv", headers["business_settings"], {"id", "currency_code", "delivery_fee", "tax_rate", "is_active"})

    department_ids = unique(departments, "id", "departments.csv")
    brand_ids = unique(brands, "id", "brands.csv")
    class_ids = unique(classes, "id", "activity_classifications.csv")
    activity_ids = unique(activities, "id", "activities.csv")
    product_ids = unique(products, "id", "products.csv")
    variant_ids = unique(variants, "id", "product_variants.csv")
    supplier_ids = unique(suppliers, "id", "suppliers.csv")
    location_ids = unique(locations, "id", "inventory_locations.csv")
    unique(departments, "slug", "departments.csv")
    unique(activities, "slug", "activities.csv")
    unique(classes, "slug", "activity_classifications.csv")
    unique(products, "slug", "products.csv")
    unique(variants, "sku", "product_variants.csv")
    unique(locations, "code", "inventory_locations.csv")

    if any(row["department_id"] not in department_ids for row in products):
        raise BundleError("Products reference an unavailable department")
    if any(row["brand_id"] and row["brand_id"] not in brand_ids for row in products):
        raise BundleError("Products reference an unavailable brand")
    if any(row["product_id"] not in product_ids for row in variants + product_activities + audiences):
        raise BundleError("A product child row references an unavailable product")
    if any(row["product_id"] not in product_ids or row["activity_id"] not in activity_ids for row in product_activities):
        raise BundleError("Product activity mapping has a missing reference")
    if any(row["activity_id"] not in activity_ids or row["classification_id"] not in class_ids for row in class_map):
        raise BundleError("Activity classification mapping has a missing reference")
    if any(row["audience"] not in {"Men", "Women", "Kids", "Unisex"} for row in audiences):
        raise BundleError("Product audience is outside the schema allowlist")
    if any(not row["name"].strip() for row in suppliers):
        raise BundleError("Supplier name cannot be blank")

    try:
        if any(float(row["price"]) < 0 for row in variants):
            raise BundleError("Variant prices cannot be negative")
    except (ValueError, KeyError) as exc:
        raise BundleError("Variant price is malformed") from exc
    if any(row["is_active"].strip().lower() not in {"true", "false", "t", "f", "1", "0"} for table in (products, variants, suppliers, locations, settings) for row in table):
        raise BundleError("Invalid boolean value")

    required_locations = {"CENTRAL-WH": "Warehouse", "MAIN-STORE": "Store"}
    actual_locations = {row["code"]: row["location_type"] for row in locations}
    if actual_locations != required_locations:
        raise BundleError("Operational location codes/types differ from the approved pair")
    if len(settings) != 1 or settings[0]["currency_code"] != "PHP" or not is_true(settings[0]["is_active"]):
        raise BundleError("Expected exactly one active PHP business-settings source record")

    active_products = sum(is_true(row["is_active"]) for row in products)
    active_variants = sum(is_true(row["is_active"]) for row in variants)
    if (len(products), active_products) != (203, EXPECTED_ACTIVE_PRODUCTS):
        raise BundleError("Product counts differ from the verified archived snapshot")
    if (len(variants), active_variants) != (833, EXPECTED_ACTIVE_VARIANTS):
        raise BundleError("Variant counts differ from the verified archived snapshot")

    return {
        "table_counts": {table: len(rows) for table, rows in tables.items()},
        "active_products": active_products,
        "active_variants": active_variants,
        "locations": {code: kind for code, kind in sorted(actual_locations.items())},
    }


def self_test(directory: Path) -> None:
    # In-memory faults prove the key/reference guards without changing any CSV.
    _, variants = read_csv(directory / "product_variants.csv")
    if not variants:
        raise BundleError("Self-test requires the source variant rows")
    test_rows = [dict(row) for row in variants]
    test_rows[-1]["sku"] = test_rows[0]["sku"]
    try:
        unique(test_rows, "sku", "self-test")
    except BundleError:
        print("PASS: duplicate SKU fault detected in memory.")
    else:
        raise BundleError("Self-test failed to detect duplicate SKU")

    _, activities = read_csv(directory / "product_activities.csv")
    test_map = [dict(row) for row in activities]
    test_map[0]["activity_id"] = "999999999"
    activity_ids = {row["id"] for row in read_csv(directory / "activities.csv")[1]}
    if any(row["activity_id"] not in activity_ids for row in test_map):
        print("PASS: dangling activity reference fault detected in memory.")
    else:
        raise BundleError("Self-test failed to detect dangling activity reference")

    header, _ = read_csv(directory / "product_variants.csv")
    if "stock_quantity" not in header:
        print("PASS: forbidden stock import field is absent.")
    else:
        raise BundleError("Self-test failed to detect stock column exclusion")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", nargs="?", type=Path, default=Path(__file__).resolve().parents[1] / "supabase" / "initialization" / "master-data-20261217")
    parser.add_argument("--self-test", action="store_true", help="Run in-memory negative checks after validating the bundle")
    args = parser.parse_args()
    try:
        result = load_and_validate(args.bundle.resolve())
        print("PASS: master-data manifest checksums, snapshot counts, keys, references and scope verified.")
        print("Counts: " + ", ".join(f"{name}={count}" for name, count in result["table_counts"].items()))
        print(f"PASS: {result['active_products']} active products; {result['active_variants']} active variants.")
        print("PASS: only CENTRAL-WH and MAIN-STORE locations; variant stock and production image URLs are excluded.")
        if args.self_test:
            self_test(args.bundle.resolve())
            print("PASS: self-tests altered memory only; source files were unchanged.")
    except (BundleError, OSError, json.JSONDecodeError) as exc:
        print(f"FAIL: {exc}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
