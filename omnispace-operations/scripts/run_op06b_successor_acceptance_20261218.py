#!/usr/bin/env python3
"""Fail-closed runner for the local OP-06B populated-data acceptance SQL."""
from __future__ import annotations
import argparse, csv, json, subprocess, sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SQL = ROOT / "supabase/initialization/op06b-20261218/validate_op06b_populated_readonly.sql"
CONTAINER = "supabase_db_progear-local-reconstruction"
EXPECTED = {
    "sales_count", "36_month_window", "staff_roster_16_11_5", "staff_role_workplace_distribution",
    "employment_dates_valid", "staff_access_matches_employment_and_identity", "single_local_admin_auth_identity",
    "synthetic_historical_customers_unlinked", "line_discount_equals_order_discount", "walk_in_discounts_zero",
    "online_discount_code_provenance", "channel_tax_formula", "payable_total_formula", "completed_sales_paid_in_full",
    "cancelled_sales_have_no_successful_payment", "refunds_within_successful_payment",
    "return_refund_matches_successful_refund_ledger", "product_lifecycle_complete", "sales_within_product_lifecycle",
    "purchase_receipt_origin_valid", "transfer_movements_paired", "completed_sale_fifo_quantity",
    "stock_and_fifo_layers_match_both_directions", "variant_stock_aggregate_matches_locations",
    "no_discontinued_saleable_stock", "no_negative_running_inventory", "cancelled_online_reservations_released",
    "inventory_sale_movement_at_checkout_or_fulfillment", "fulfillment_completion_after_payment_and_shipping",
    "historical_events_within_2026_11_30_cutoff",
    "staff_actor_role_location_tenure", "return_receipt_inspection_disposition_chronology",
    "lifecycle_writeoffs_on_or_before_final_day",
}

class AcceptanceError(Exception): pass

def parse_rows(output: str) -> dict[str, int]:
    rows: dict[str, int] = {}
    for line in output.splitlines():
        line = line.strip()
        if not line:
            continue
        parts = line.split("|")
        if len(parts) != 2:
            raise AcceptanceError(f"Unexpected validator output row: {line!r}")
        name, raw = parts
        if name not in EXPECTED:
            raise AcceptanceError(f"Unexpected acceptance check: {name}")
        if name in rows:
            raise AcceptanceError(f"Duplicate acceptance check: {name}")
        try:
            value = int(raw)
        except ValueError as exc:
            raise AcceptanceError(f"Non-integer failure count for {name}") from exc
        if value < 0:
            raise AcceptanceError(f"Negative failure count for {name}")
        rows[name] = value
    missing = EXPECTED - rows.keys()
    if missing:
        raise AcceptanceError("Missing acceptance checks: " + ", ".join(sorted(missing)))
    return rows

def require_zero(rows: dict[str, int]) -> None:
    failed = {name: value for name, value in rows.items() if value != 0}
    if failed:
        raise AcceptanceError("Acceptance checks reported violations: " + json.dumps(failed, sort_keys=True))

def parser_self_test() -> None:
    clean = "\n".join(f"{name}|0" for name in sorted(EXPECTED))
    require_zero(parse_rows(clean))
    broken = clean.replace("sales_count|0", "sales_count|1")
    try: require_zero(parse_rows(broken))
    except AcceptanceError: pass
    else: raise AcceptanceError("Self-test failed to reject a nonzero material check.")
    try: parse_rows(clean + "\nsales_count|0")
    except AcceptanceError: pass
    else: raise AcceptanceError("Self-test failed to reject a duplicate check.")
    try: parse_rows("\n".join(f"{name}|0" for name in sorted(EXPECTED - {"sales_count"})))
    except AcceptanceError: pass
    else: raise AcceptanceError("Self-test failed to reject an incomplete check set.")

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true", help="test the fail-closed result parser only")
    args = parser.parse_args()
    parser_self_test()
    if args.self_test:
        print(f"PASS: fail-closed parser self-tests ({len(EXPECTED)} required checks).")
        return 0
    if not SQL.is_file():
        print(f"FAIL: validator SQL is missing: {SQL}", file=sys.stderr); return 2
    copy = subprocess.run(["docker", "cp", str(SQL), f"{CONTAINER}:/tmp/op06b_validate.sql"], text=True, capture_output=True)
    if copy.returncode:
        print("FAIL: unable to stage validator SQL in the isolated local container.", file=sys.stderr)
        print(copy.stderr, file=sys.stderr); return 2
    cmd = ["docker", "exec", CONTAINER, "psql", "-X", "-qAt", "-F", "|", "-v", "ON_ERROR_STOP=1", "-U", "supabase_admin", "-d", "postgres", "-f", "/tmp/op06b_validate.sql"]
    run = subprocess.run(cmd, text=True, capture_output=True)
    if run.returncode:
        print("FAIL: read-only SQL execution failed.", file=sys.stderr)
        print(run.stderr, file=sys.stderr); return 2
    try:
        rows = parse_rows(run.stdout)
    except AcceptanceError as exc:
        print(f"FAIL: fail-closed output validation: {exc}", file=sys.stderr); return 2
    out_csv = ROOT / "handoff/op06b_successor_acceptance_2026-12-18.csv"
    out_json = ROOT / "handoff/op06b_successor_acceptance_2026-12-18.json"
    out_csv.parent.mkdir(parents=True, exist_ok=True)
    with out_csv.open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f); writer.writerow(["check_name", "failures"])
        writer.writerows((name, rows[name]) for name in sorted(rows))
    failed = {name: value for name, value in rows.items() if value}
    evidence = {"target": "corrected isolated local progear-local-reconstruction", "checked_at_utc": datetime.now(timezone.utc).isoformat(), "check_count": len(rows), "status": "PASS" if not failed else "FAIL", "failed_checks": failed, "checks": rows}
    out_json.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    print(f"Parser self-tests: PASS ({len(EXPECTED)} checks required; nonzero, duplicate and missing rows rejected)")
    print(f"Database checks: {len(rows)} total; {len(failed)} nonzero")
    print(f"CSV evidence: {out_csv}")
    print(f"JSON evidence: {out_json}")
    if failed:
        print("FAIL: acceptance is not complete: " + json.dumps(failed, sort_keys=True), file=sys.stderr)
        return 1
    print("PASS: all database acceptance checks are zero.")
    return 0

if __name__ == "__main__": raise SystemExit(main())
