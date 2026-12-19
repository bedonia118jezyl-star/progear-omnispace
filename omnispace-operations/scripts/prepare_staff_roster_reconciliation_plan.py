#!/usr/bin/env python3
"""Build a review-only staff reconciliation plan; never connects to a DB."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
from datetime import date
from pathlib import Path
from typing import Any

SEED_SHA256 = "AD5440E0190DC83F8023C9603A68E730BF6FDE654042C8BFD6A186BC0205AAFB"
CURRENT_COLUMNS = {
    "staff_id", "role", "job_title", "location_code", "is_active",
    "employment_start_date", "employment_end_date", "provisioning_status",
    "access_status", "has_auth_link", "historical_transaction_count",
    "earliest_transaction_date", "latest_transaction_date",
}
MAPPING_COLUMNS = {
    "staff_id", "roster_key", "verified_employment_start_date",
    "employment_date_source",
}
FORBIDDEN_COLUMNS = {
    "full_name", "email", "auth_user_id", "auth_user_uuid", "password",
    "token", "phone", "address",
}


class PlanError(ValueError):
    pass


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def read_csv(path: Path, required: set[str], label: str) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        header = set(reader.fieldnames or [])
        if FORBIDDEN_COLUMNS & header:
            raise PlanError(f"{label} must not contain names, emails, Auth IDs, or credentials")
        if not required <= header:
            raise PlanError(f"{label} is missing required columns")
        rows = list(reader)
    if any(None in row for row in rows):
        raise PlanError(f"{label} contains malformed rows")
    return rows


def approved_roster(seed_path: Path) -> list[dict[str, Any]]:
    if file_sha256(seed_path) != SEED_SHA256:
        raise PlanError("Frozen approved roster seed checksum changed")
    text = seed_path.read_text(encoding="utf-8")
    match = re.search(r"FROM\s*\(VALUES(.*?)\)\s+AS\s+employee\(", text, re.I | re.S)
    if not match:
        raise PlanError("Could not read approved roster values")
    pattern = re.compile(
        r"\(\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*"
        r"(NULL::text|'([^']*)')\s*,\s*DATE\s*'([^']+)'\s*,\s*"
        r"(NULL::date|DATE\s*'([^']+)')\s*,\s*(true|false)\s*\)", re.I,
    )
    roster: list[dict[str, Any]] = []
    for m in pattern.finditer(match.group(1)):
        name, email, role, title, _loc_expr, location_code, start, end_expr, end_date, active = m.groups()
        roster.append({
            "roster_key": email.split("@", 1)[0].casefold(),
            "full_name": name,
            "email": email,
            "role": role,
            "job_title": title,
            "location_code": location_code or "",
            "employment_start_date": start,
            "employment_end_date": end_date or "",
            "is_active": active.lower() == "true",
        })
    if len(roster) != 16 or len({r["roster_key"] for r in roster}) != 16:
        raise PlanError("Approved roster must contain 16 unique employees")
    validate_roster_shape(roster)
    return roster


def validate_roster_shape(roster: list[dict[str, Any]]) -> None:
    if sum(bool(row["is_active"]) for row in roster) != 11 or sum(not row["is_active"] for row in roster) != 5:
        raise PlanError("Approved roster must be 11 active and 5 former employees")
    expected = {
        ("Admin", "Administrator", "", True): 1,
        ("Manager", "Store Manager", "MAIN-STORE", True): 1,
        ("Manager", "Warehouse Manager", "CENTRAL-WH", True): 1,
        ("Manager", "Warehouse Manager", "CENTRAL-WH", False): 1,
        ("Inventory Staff", "Warehouse Inventory Staff", "CENTRAL-WH", True): 3,
        ("Inventory Staff", "Warehouse Inventory Staff", "CENTRAL-WH", False): 1,
        ("Inventory Staff", "Store Inventory Staff", "MAIN-STORE", True): 2,
        ("Inventory Staff", "Store Inventory Staff", "MAIN-STORE", False): 1,
        ("Sales Staff", "Sales Staff", "MAIN-STORE", True): 3,
        ("Sales Staff", "Sales Staff", "MAIN-STORE", False): 2,
    }
    actual: dict[tuple[str, str, str, bool], int] = {}
    for row in roster:
        key = (row["role"], row["job_title"], row["location_code"], row["is_active"])
        actual[key] = actual.get(key, 0) + 1
        if row["employment_end_date"] and row["is_active"]:
            raise PlanError("Active roster row has an end date")
        if not row["employment_end_date"] and not row["is_active"]:
            raise PlanError("Former roster row has no end date")
        if row["employment_end_date"] and row["employment_end_date"] < row["employment_start_date"]:
            raise PlanError("Employment end precedes start")
    if actual != expected:
        raise PlanError("Role, position, or workplace counts differ from the approved roster")


def build_plan(
    roster: list[dict[str, Any]],
    current: list[dict[str, str]],
    mappings: list[dict[str, str]],
) -> dict[str, Any]:
    validate_roster_shape(roster)
    if len(current) != 4:
        raise PlanError("Expected exactly four existing staff records; reconcile the source inventory first")
    if len({row["staff_id"] for row in current}) != 4 or any(not row["staff_id"].isdigit() for row in current):
        raise PlanError("Existing staff IDs must be unique positive numeric IDs")
    if len({row["staff_id"] for row in mappings}) != 4 or len(mappings) != 4:
        raise PlanError("Every existing staff row must have exactly one explicit mapping")
    by_id = {row["staff_id"]: row for row in current}
    roster_by_key = {row["roster_key"]: row for row in roster}
    if set(by_id) != {row["staff_id"] for row in mappings}:
        raise PlanError("Mapping must cover exactly the four existing staff IDs")
    keys = [row["roster_key"] for row in mappings]
    if len(set(keys)) != 4 or any(key not in roster_by_key for key in keys):
        raise PlanError("Mappings must use four distinct approved roster keys")

    existing_admins = [row for row in current if row["role"] == "Admin" and row["is_active"].lower() in {"true", "t", "1"}]
    if len(existing_admins) != 1 or existing_admins[0]["has_auth_link"].lower() not in {"true", "t", "1"}:
        raise PlanError("A single active linked Admin must be present and preserved")
    by_mapping = {row["staff_id"]: row for row in mappings}
    admin_map = by_mapping[existing_admins[0]["staff_id"]]
    if admin_map["roster_key"] != "administrator":
        raise PlanError("The existing Admin must map to the organization-wide Admin roster position")

    updates = []
    for mapping in mappings:
        source = by_id[mapping["staff_id"]]
        target = roster_by_key[mapping["roster_key"]]
        if not target["is_active"]:
            raise PlanError("An existing authenticated identity cannot be mapped to a former employee")
        if source["is_active"].lower() not in {"true", "t", "1"}:
            raise PlanError("Inactive source staff cannot be promoted into an active roster position")
        if not mapping["employment_date_source"].strip():
            raise PlanError("Existing staff start dates require a verified source")
        start = date.fromisoformat(mapping["verified_employment_start_date"])
        existing_start = source["employment_start_date"].strip()
        if existing_start and date.fromisoformat(existing_start) != start:
            raise PlanError("Mapped start date conflicts with the existing staff source")
        earliest = source["earliest_transaction_date"].strip()
        latest = source["latest_transaction_date"].strip()
        if earliest and start > date.fromisoformat(earliest):
            raise PlanError("Verified employment start is after an attributed historical transaction")
        if latest and source["employment_end_date"].strip() and date.fromisoformat(latest) > date.fromisoformat(source["employment_end_date"]):
            raise PlanError("A historical transaction is after the employee's end date")
        if target["role"] == "Admin" and target["location_code"]:
            raise PlanError("Admin must have organization-wide location scope")
        updates.append({
            "staff_id": int(source["staff_id"]),
            "roster_key": target["roster_key"],
            "role": target["role"],
            "job_title": target["job_title"],
            "location_code": target["location_code"],
            "employment_start_date": start.isoformat(),
            "employment_end_date": None,
            "is_active": True,
            "preserve_existing_name_email_auth_link_access_states": True,
            "preserve_transaction_foreign_keys_by_staff_id": True,
        })

    mapped_keys = set(keys)
    inserts = []
    for target in roster:
        if target["roster_key"] in mapped_keys:
            continue
        inserts.append({
            **target,
            "auth_user_id": None,
            "provisioning_status": "cancelled",
            "access_status": "suspended",
            "reason": "unlinked roster history only; no Auth account or invitation",
        })

    if len(updates) != 4 or len(inserts) != 12 or len(updates) + len(inserts) != 16:
        raise PlanError("Reconciliation plan would not produce exactly 16 staff rows")
    return {
        "format_version": 1,
        "plan_status": "REVIEW_ONLY_NOT_EXECUTED",
        "preserve_existing_staff_ids_and_auth_links": True,
        "existing_staff_updates": updates,
        "unlinked_roster_inserts": inserts,
        "resulting_staff_count": 16,
        "resulting_active_employment_count": 11,
        "resulting_former_employment_count": 5,
        "database_connection_used": False,
        "auth_account_changes": False,
    }


def self_test(seed_path: Path) -> None:
    roster = approved_roster(seed_path)
    by_key = {row["roster_key"]: row for row in roster}
    keys = ["administrator", "bianca.reyes", "danielle.cruz", "isaac.torres"]
    sources = [
        ("101", "Admin"), ("102", "Manager"),
        ("103", "Inventory Staff"), ("104", "Sales Staff"),
    ]
    current = []
    mappings = []
    for (staff_id, role), key in zip(sources, keys):
        start = by_key[key]["employment_start_date"]
        current.append({
            "staff_id": staff_id, "role": role, "job_title": "Fixture",
            "location_code": "", "is_active": "true",
            "employment_start_date": start, "employment_end_date": "",
            "provisioning_status": "active", "access_status": "active",
            "has_auth_link": "true", "historical_transaction_count": "1",
            "earliest_transaction_date": start, "latest_transaction_date": start,
        })
        mappings.append({
            "staff_id": staff_id, "roster_key": key,
            "verified_employment_start_date": start,
            "employment_date_source": "isolated in-memory test fixture",
        })
    plan = build_plan(roster, current, mappings)
    assert len(plan["existing_staff_updates"]) == 4
    assert len(plan["unlinked_roster_inserts"]) == 12
    assert all(row["auth_user_id"] is None for row in plan["unlinked_roster_inserts"])
    assert all(row["preserve_existing_name_email_auth_link_access_states"] for row in plan["existing_staff_updates"])
    print("PASS: four existing identities are retained and 12 unlinked rows are planned in memory.")
    invalid = [dict(row) for row in mappings]
    invalid[1]["roster_key"] = "lara.bautista"
    try:
        build_plan(roster, current, invalid)
    except PlanError:
        print("PASS: mapping an authenticated source identity to a former employee is rejected.")
    else:
        raise PlanError("Self-test failed to reject former-employee mapping")
    bad = [dict(row) for row in mappings]
    bad[0]["verified_employment_start_date"] = "2024-01-01"
    try:
        build_plan(roster, current, bad)
    except PlanError:
        print("PASS: conflict with the existing employment start date is rejected.")
    else:
        raise PlanError("Self-test failed to reject inconsistent start date")
    print("PASS: staff plan self-tests used synthetic data in memory only.")


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    seed = root / "supabase" / "progear_approved_staff_roster_seed.sql"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--current-staff", type=Path)
    parser.add_argument("--mapping", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    try:
        roster = approved_roster(seed)
        if args.self_test:
            self_test(seed)
            return 0
        if not args.current_staff or not args.mapping or not args.output:
            raise PlanError("Provide --current-staff, --mapping and --output; the default mode is plan-only.")
        current = read_csv(args.current_staff, CURRENT_COLUMNS, "Current staff snapshot")
        mappings = read_csv(args.mapping, MAPPING_COLUMNS, "Staff mapping")
        plan = build_plan(roster, current, mappings)
        out = args.output.resolve()
        if out.exists():
            raise PlanError("Refusing to overwrite an existing plan file")
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(plan, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print("PASS: review-only staff plan created; no database/Auth connection or change occurred.")
        print(f"Existing rows preserved: {len(plan['existing_staff_updates'])}; unlinked roster rows: {len(plan['unlinked_roster_inserts'])}.")
    except (PlanError, OSError, ValueError) as exc:
        print(f"BLOCKED: {exc}")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
