"""Build a sanitized, source-derived H09A staging bundle without changing frozen inputs."""

from __future__ import annotations

import csv
import hashlib
import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
OPS = REPO / "omnispace-operations"
SOURCE = OPS / "supabase/initialization/master-data-20261217"
OVERLAY = OPS / "handoff/PRODUCT_DESCRIPTION_REFRESH_2026-12-15.csv"
OUTPUT = OPS / "supabase/initialization/h09a-staging-20261219-v2"
TABLE_FILES = {
    "activities": "activities.csv",
    "activity_classification_map": "activity_classification_map.csv",
    "activity_classifications": "activity_classifications.csv",
    "brands": "brands.csv",
    "business_settings": "business_settings.csv",
    "departments": "departments.csv",
    "inventory_locations": "inventory_locations.csv",
    "product_activities": "product_activities.csv",
    "product_audiences": "product_audiences.csv",
    "product_variants": "product_variants.csv",
    "products": "products.csv",
    "suppliers": "suppliers.csv",
}


def read_csv(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        return list(reader.fieldnames or []), list(reader)


def write_csv(path: Path, headers: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=headers, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().upper()


def join_options(values: list[str]) -> str:
    return ", ".join(values)


def main() -> None:
    if OUTPUT.exists():
        raise SystemExit(f"Refusing to overwrite existing candidate: {OUTPUT}")
    source_manifest = json.loads((SOURCE / "manifest.json").read_text(encoding="utf-8"))
    for filename, expected in source_manifest["files_sha256"].items():
        if sha256(SOURCE / filename) != expected.upper():
            raise SystemExit(f"Pinned source checksum mismatch: {filename}")

    OUTPUT.mkdir(parents=True)
    source_rows = {table: read_csv(SOURCE / filename) for table, filename in TABLE_FILES.items()}
    _, proposed = read_csv(OVERLAY)
    products = source_rows["products"][1]
    products_by_id = {row["id"]: row for row in products}
    proposed_by_id = {row["product_id"]: row for row in proposed}
    if len(products) != 203 or len(proposed) != 203 or set(products_by_id) != set(proposed_by_id):
        raise SystemExit("Description source/overlay must match the exact 203 product IDs.")
    for pid, item in proposed_by_id.items():
        if item["product_name"] != products_by_id[pid]["name"] or not item["new_description"].strip():
            raise SystemExit(f"Description overlay key/name/text mismatch for product {pid}.")

    brands = {row["id"]: row["name"] for row in source_rows["brands"][1]}
    activities = {row["id"]: row["name"] for row in source_rows["activities"][1]}
    product_activities: dict[str, list[str]] = {}
    for row in source_rows["product_activities"][1]:
        product_activities.setdefault(row["product_id"], []).append(activities[row["activity_id"]])
    product_variants: dict[str, list[dict[str, str]]] = {}
    for row in source_rows["product_variants"][1]:
        product_variants.setdefault(row["product_id"], []).append(row)

    reviewed = []
    for pid, product in products_by_id.items():
        brand = brands.get(product["brand_id"], "")
        acts = sorted(set(product_activities.get(pid, [])), key=str.casefold)
        variants = product_variants.get(pid, [])
        sizes = list(dict.fromkeys(v["size"].strip() for v in variants if v.get("size", "").strip()))
        colors = sorted({v["color"].strip() for v in variants if v.get("color", "").strip()}, key=str.casefold)
        materials = sorted({v["material"].strip() for v in variants if v.get("material", "").strip()}, key=str.casefold)
        description = f"{brand + ' ' if brand else ''}{product['name']}"
        if acts:
            description += " for " + ", ".join(acts)
        description += "."
        if sizes:
            description += " Size options on record: " + join_options(sizes) + "."
        if colors:
            description += " Colors on record: " + join_options(colors) + "."
        if materials:
            description += " Materials on record: " + join_options(materials) + "."
        description += " Check the selected variant for exact specifications before ordering."
        product["description"] = description
        reviewed.append({
            "product_id": pid,
            "product_name": product["name"],
            "brand": brand,
            "previous_description": proposed_by_id[pid]["previous_description"],
            "reviewed_description": description,
        })

    suppliers = source_rows["suppliers"][1]
    if len(suppliers) != 6:
        raise SystemExit("Expected exactly six source suppliers.")
    for index, supplier in enumerate(suppliers, start=1):
        supplier["contact_person"] = f"Fictional Staging Contact {index:02d}"
        supplier["phone"] = "N/A"
        supplier["email"] = f"supplier-{index:02d}@example.invalid"
        supplier["address"] = "Fictional staging supplier profile"

    settings = source_rows["business_settings"][1]
    if len(settings) != 1 or settings[0]["currency_code"] != "PHP" or settings[0]["tax_rate"] != "0.1200":
        raise SystemExit("Unexpected archived settings; refusing transformation.")
    settings[0]["delivery_fee"] = "100.00"

    for table, filename in TABLE_FILES.items():
        headers, rows = source_rows[table]
        write_csv(OUTPUT / filename, headers, rows)
    write_csv(
        OUTPUT / "reviewed_product_descriptions.csv",
        ["product_id", "product_name", "brand", "previous_description", "reviewed_description"],
        reviewed,
    )
    (OUTPUT / "README.md").write_text(
        """# H09A Replacement Staging Master-Data Candidate v2

Status: prepared, not applied. Target: ProGear-Staging-v2 (`wdhtqcsfprttjfidvyzq`).

Derived from checksum-verified `progear-master-data-20261217-r2`; the archived source and earlier candidate are unchanged. Contains catalog/master data only. Excludes staff/Auth, customers, transactions, opening inventory, images, and synchronization access.

The derived values use PHP, 12% tax, and PHP 100 delivery fee. Six supplier contact records use `.invalid` emails, phone `N/A`, and fictional profile addresses. Product text is limited to product/brand names, mapped activities, and recorded size, color, and material options. Asia/Manila remains app/reporting configuration; no timezone column is present in `business_settings`. Click & Collect and POS remain fee-free under existing transaction logic.

`apply_master_data_transaction.sql` is generated separately. Review its SHA-256 and verify the exact dashboard target before execution. It uses a single transaction and fail-closed pre/post conditions. The archived loopback-only loader is neither included nor modified.
""",
        encoding="utf-8",
        newline="\n",
    )
    hashes = {path.name: sha256(path) for path in sorted(OUTPUT.iterdir()) if path.is_file()}
    manifest = {
        "candidate_id": "progear-h09a-staging-20261219-v2",
        "target_project_ref": "wdhtqcsfprttjfidvyzq",
        "source_bundle_id": source_manifest["bundle_id"],
        "source_archive_sha256": source_manifest["source"]["sha256"],
        "source_manifest_sha256": sha256(SOURCE / "manifest.json"),
        "files_sha256": hashes,
        "tables": {t: {"file": f, "row_count": len(source_rows[t][1])} for t, f in sorted(TABLE_FILES.items())},
        "transformations": {
            "currency": "PHP",
            "tax_rate": "0.1200",
            "delivery_fee": "100.00",
            "timezone": "Asia/Manila app/reporting configuration; no database column added",
            "supplier_contacts": "synthetic, non-routable .invalid email; phone N/A; fictional address",
            "descriptions": "203 product-keyed descriptions limited to source catalog and variant facts",
            "opening_inventory": "none",
            "images": "omitted; source archive has no product image URLs",
        },
    }
    (OUTPUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"output": str(OUTPUT), "tables": len(TABLE_FILES), "rows": sum(len(v[1]) for v in source_rows.values()), "descriptions": len(reviewed), "files_pinned": len(hashes)}))


if __name__ == "__main__":
    main()
