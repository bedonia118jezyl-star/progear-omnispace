"""Fail-closed, read-only RS-04 catalog snapshot runner.

This is a limited precheck, not full acceptance. Hosted use requires an explicit
project ref, owner confirmation flags, and separate authorization. It always uses
Supabase CLI 3.6.0 with --read-only and never supplies credentials on the command
line. The local test mode is restricted to the named disposable stack under TEMP.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
QUERY = ROOT / "supabase" / "tests" / "replacement_staging_catalog_readonly.sql"
OLD_STAGING = "corcfscscbttapyppyjy"
PRODUCTION = "chirlzxkhscwfjhkwqug"
CLI = ["npx", "--yes", "supabase@3.6.0"]


def run_cli(args: list[str]) -> subprocess.CompletedProcess[str]:
    command = CLI + args
    if os.name == "nt":
        # npx is a .cmd shim on Windows; list2cmdline safely quotes validated args.
        return subprocess.run(subprocess.list2cmdline(command), cwd=ROOT, text=True, capture_output=True, shell=True)
    return subprocess.run(command, cwd=ROOT, text=True, capture_output=True)


def expected_versions() -> list[str]:
    return sorted(p.name.split("_", 1)[0] for p in (ROOT / "supabase" / "migrations").glob("*.sql"))


def parse_json(stdout: str) -> dict:
    for i, ch in enumerate(stdout):
        if ch == "{":
            try:
                obj, _ = json.JSONDecoder().raw_decode(stdout[i:])
                if isinstance(obj, dict) and isinstance(obj.get("rows"), list):
                    return obj
            except json.JSONDecodeError:
                continue
    raise ValueError("CLI did not return a parseable read-only query result")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--project-ref", help="Replacement ref copied from the dashboard")
    ap.add_argument("--confirm-project-name", help="Must exactly equal ProGear-Staging-v2")
    ap.add_argument("--authorize-hosted-readonly", action="store_true", help="Explicitly authorizes read-only hosted catalog queries")
    ap.add_argument("--local-test-workdir", help="Only for isolated testing: TEMP\\progear-rs02-accepted-20261217")
    args = ap.parse_args()

    if args.local_test_workdir:
        temp = Path(os.environ.get("TEMP", "")).resolve()
        workdir = Path(args.local_test_workdir).resolve()
        if temp not in workdir.parents or workdir.name != "progear-rs02-accepted-20261217" or not (workdir / "supabase" / "config.jsonc").exists():
            print("FAIL: local test mode requires the named disposable stack under TEMP.")
            return 2
        target_args: list[str] = []
        expected_ref = None
    else:
        ref = args.project_ref or ""
        if not re.fullmatch(r"[a-z0-9]{20}", ref):
            print("FAIL: supply a valid explicit 20-character replacement project ref.")
            return 2
        if ref in {OLD_STAGING, PRODUCTION}:
            print("FAIL: known old-staging and production refs are forbidden.")
            return 2
        if args.confirm_project_name != "ProGear-Staging-v2":
            print("FAIL: confirm the dashboard project name exactly as ProGear-Staging-v2.")
            return 2
        if not args.authorize_hosted_readonly:
            print("FAIL: hosted execution requires --authorize-hosted-readonly.")
            return 2
        workdir = ROOT
        expected_ref = ref
        target_args = [f"--remote={ref}"]

    ver = run_cli(["--version"])
    if ver.returncode or ver.stdout.strip() != "3.6.0":
        print("FAIL: pinned Supabase CLI 3.6.0 is unavailable; no query was run.")
        return 2
    cmd = ["db", "query", *target_args, "--workdir", str(workdir), "--read-only", "--output", "json", "--file", str(QUERY)]
    result = run_cli(cmd)
    if result.returncode:
        print("FAIL: read-only catalog query failed; no credentials or raw database output are displayed.")
        return 2
    target_line = next((line.strip() for line in (result.stdout + "\n" + result.stderr).splitlines() if "Target:" in line), "")
    if expected_ref and (not target_line or expected_ref not in target_line):
        print("FAIL: CLI target evidence did not contain the exact supplied project ref; results rejected.")
        return 2
    if not expected_ref and "Target: local stack (" not in target_line:
        print(f"FAIL: local test mode did not connect to a local stack; target evidence was {target_line or 'missing'}; results rejected.")
        return 2
    try:
        payload = parse_json(result.stdout)
        rows = payload["rows"]
        snap = rows[0].get("snapshot") if rows else None
        if isinstance(snap, str):
            snap = json.loads(snap)
        if not isinstance(snap, dict):
            raise ValueError("snapshot row missing")
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        print("FAIL: result format/target evidence was not recognized; results rejected.")
        return 2

    expected = expected_versions()
    actual = snap.get("migration_versions")
    if actual == expected:
        print(f"PASS: migration ledger exactly matches {len(expected)} active migration versions.")
    else:
        print("FAIL: migration ledger has missing or unexpected versions.")
    for key, label in [("rls_disabled_relation_count", "RLS-disabled table count"),
                       ("security_definer_without_search_path_count", "security-definer routines without configured search_path"),
                       ("sync_allowlist_count", "OmniSpace allowlist rows")]:
        val = snap.get(key)
        if val == 0:
            print(f"PASS: {label} is zero.")
        elif val is None:
            print(f"NOT VERIFIED: {label} unavailable.")
        else:
            print(f"FAIL: {label} is nonzero.")
    for label in ["application relation/routine semantics", "columns, constraints, indexes and trigger definitions",
                  "RLS policy expressions", "column/sequence/function effective grants and inherited roles",
                  "default ACL intent", "nested view exposure", "approved service-role access", 
                  "staff/MFA definitions", "rev2 object exactness", "dashboard Data API/Auth configuration",
                  "operational record emptiness", "behavioral Auth/RLS/application checks"]:
        print(f"NOT VERIFIED: {label}; requires a separately reviewed baseline or authorized behavioral/dashboard check.")
    print(f"Evidence target: {target_line}")
    print("This limited catalog snapshot is not a replacement staging acceptance sign-off.")
    print("OVERALL: NOT VERIFIED - required acceptance categories remain unverified; hosted sign-off is blocked.")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
