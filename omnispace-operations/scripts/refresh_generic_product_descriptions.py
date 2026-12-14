"""Replace the seeded one-line product-description template with fact-based copy.

Safe by default: run with --apply to update only active products whose current
description exactly matches the known generic template. Requires the existing
backend Supabase environment variables. No order, customer, or inventory data
is read or changed.
"""

from __future__ import annotations

import argparse
import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.supabase_client import admin_supabase  # noqa: E402


GENERIC = re.compile(
    r"^\s*.+? designed for use in its corresponding sport, fitness, outdoor, "
    r"or recreational activity\.\s*$",
    re.IGNORECASE,
)
ACTIVITY_SELECT = "id, name"
PRODUCT_SELECT = (
    "id, name, description, departments(name), brands(name), "
    "product_activities(activity_id), product_variants(size, color, material, attributes)"
)


def unique(values: list[object]) -> list[str]:
    return sorted({str(value).strip() for value in values if value is not None and str(value).strip()})


def human_list(values: list[str]) -> str:
    if not values:
        return ""
    if len(values) == 1:
        return values[0]
    if len(values) == 2:
        return f"{values[0]} and {values[1]}"
    return f"{', '.join(values[:-1])}, and {values[-1]}"


def polished(value: str) -> str:
    value = value.strip()
    value = re.sub(r"\bus\b", "US", value, flags=re.IGNORECASE)
    value = re.sub(r"\b(\d+)d\b", r"\1D", value, flags=re.IGNORECASE)
    for acronym in ("pvc", "eva", "tpe", "ixpe", "mdf", "abs", "led", "bpa"):
        value = re.sub(rf"\b{acronym}\b", acronym.upper(), value, flags=re.IGNORECASE)
    return value


def facts_from_variants(variants: list[dict]) -> dict[str, list[str]]:
    sizes = unique([variant.get("size") for variant in variants])
    colors = unique([variant.get("color") for variant in variants])
    materials = unique([variant.get("material") for variant in variants])
    attrs: dict[str, list[str]] = {}
    for variant in variants:
        for key, value in (variant.get("attributes") or {}).items():
            if value is None or str(value).strip().casefold() in {"", "fictional project spec"}:
                continue
            attrs.setdefault(key, []).append(str(value))
    return {
        "sizes": sizes,
        "colors": colors,
        "materials": materials,
        **{key: unique(values) for key, values in attrs.items()},
    }


def describe(product: dict, activities_by_id: dict[int, str]) -> str:
    name = product["name"].strip()
    brand = ((product.get("brands") or {}).get("name") or "").strip()
    department = ((product.get("departments") or {}).get("name") or "").strip().casefold()
    activity_names = unique([
        activities_by_id.get(link.get("activity_id"))
        for link in product.get("product_activities") or []
    ])
    activity_text = human_list(activity_names)
    activities = f" for {activity_text}" if activity_text else ""
    facts = facts_from_variants(product.get("product_variants") or [])
    name_lower = name.casefold()

    if any(word in name_lower for word in ("backpack", "duffel bag", "shoe bag", "dry bag", "ski bag", "hydration pack")):
        opening = f"{brand + ' ' if brand else ''}{name}, for carrying gear{activities}."
        capacities = facts.get("capacity_l", [])
        compartments = facts.get("compartments", [])
        additions = []
        if capacities:
            additions.append(f"Recorded capacities: {human_list([f'{value} L' for value in capacities])}.")
        if compartments:
            additions.append(f"The catalog lists {human_list(compartments)} compartments.")
        detail = " ".join(additions) or "Compare the recorded size and color options to choose the capacity that fits your kit."
    elif "footwear" in department or any(word in name_lower for word in ("shoes", "cleats", "skates", "boots")):
        opening = f"{brand + ' ' if brand else ''}{name}, for {activity_text or 'sports and training'} footwear."
        detail = "Choose a shoe size and color; recorded fit, sole, and material details are available by variant."
    elif "apparel" in department or any(word in name_lower for word in ("shirt", "jersey", "shorts", "leggings", "tracksuit", "socks", "windbreaker", "balaclava", "warmer")):
        opening = f"{brand + ' ' if brand else ''}{name}, sports apparel{activities}."
        detail = "Choose from the listed size and color options; the selected variant shows its recorded material."
    elif "protective" in department or any(word in name_lower for word in ("pads", "guards", "helmet", "gloves", "protector", "mouthguard")):
        opening = f"{brand + ' ' if brand else ''}{name}, protective gear{activities}."
        detail = "Compare the recorded size, material, and fit details before choosing an option."
    elif "camping" in department or "outdoor" in department:
        opening = f"{brand + ' ' if brand else ''}{name}, outdoor equipment{activities}."
        detail = "Compare the listed size and material options, then check variant measurements and features before ordering."
    elif "fitness" in department or any(word in name_lower for word in ("kettlebell", "exercise ball", "timer", "jump rope", "dumbbell")):
        opening = f"{brand + ' ' if brand else ''}{name}, training equipment{activities}."
        detail = "Choose a recorded size or weight for your training setup; variant details show the saved material and measurements."
    elif "game" in department or "ball" in name_lower or any(word in name_lower for word in ("racket", "paddle", "dart", "net", "chess", "shuttlecock")):
        opening = f"{brand + ' ' if brand else ''}{name}, game equipment{activities}."
        detail = "Compare the listed play sizes, weights, or grip options; each variant includes its recorded material and measurements."
    else:
        opening = f"{brand + ' ' if brand else ''}{name}, equipment{activities}."
        detail = "Review the available size, color, and material options to choose the right variant."

    option_parts = []
    if facts["sizes"] and not facts.get("capacity_l"):
        option_parts.append(f"Available options include {human_list([polished(value) for value in facts['sizes']])}.")
    if facts["colors"]:
        option_parts.append(f"Colors on record: {human_list([polished(value) for value in facts['colors']])}.")
    if facts["materials"]:
        option_parts.append(f"Materials on record: {human_list([polished(value) for value in facts['materials']])}.")
    options = " ".join(option_parts)
    return f"{opening} {detail} {options}".strip()


def fetch_catalog() -> tuple[list[dict], dict[int, str]]:
    activity_rows = admin_supabase.table("activities").select(ACTIVITY_SELECT).execute().data or []
    activities_by_id = {int(row["id"]): row["name"] for row in activity_rows}
    products: list[dict] = []
    offset = 0
    page_size = 100
    while True:
        page = (
            admin_supabase.table("products")
            .select(PRODUCT_SELECT)
            .eq("is_active", True)
            .order("id")
            .range(offset, offset + page_size - 1)
            .execute()
            .data or []
        )
        products.extend(page)
        if len(page) < page_size:
            break
        offset += page_size
    return products, activities_by_id


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Update matching product descriptions in Supabase.")
    parser.add_argument("--audit-csv", type=Path, help="Write the proposed/current descriptions to a CSV file.")
    args = parser.parse_args()

    products, activities_by_id = fetch_catalog()
    targets = [row for row in products if GENERIC.fullmatch(row.get("description") or "")]
    proposals = [(row, describe(row, activities_by_id)) for row in targets]

    print(f"Active products checked: {len(products)}")
    print(f"Generic descriptions eligible for refresh: {len(proposals)}")
    for row, description in proposals[:12]:
        print(f"{row['id']} | {row['name']}\n  {description}")
    if not args.apply:
        print("Dry run only. Pass --apply to update only rows whose saved description still matches the known generic template.")
        return 0

    updated = 0
    for row, description in proposals:
        result = (
            admin_supabase.table("products")
            .update({"description": description})
            .eq("id", row["id"])
            .eq("description", row["description"])
            .execute()
        )
        if result.data:
            updated += 1
        else:
            print(f"Skipped product {row['id']} because its description changed after preview.")

    print(f"Descriptions updated: {updated}")
    if args.audit_csv:
        args.audit_csv.parent.mkdir(parents=True, exist_ok=True)
        with args.audit_csv.open("w", encoding="utf-8-sig", newline="") as output:
            writer = csv.DictWriter(output, fieldnames=["product_id", "product_name", "previous_description", "new_description"])
            writer.writeheader()
            writer.writerows({"product_id": row["id"], "product_name": row["name"], "previous_description": row["description"], "new_description": description} for row, description in proposals)
        print(f"Audit CSV written: {args.audit_csv}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
