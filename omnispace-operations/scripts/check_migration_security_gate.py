"""Fail closed when active migrations diverge from the reviewed access manifest."""

from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "supabase" / "migrations"
POLICY_PATH = ROOT / "supabase" / "security" / "migration_security_manifest.json"
OBJECT_MANIFEST_PATH = ROOT / "supabase" / "security" / "database_object_access_manifest.json"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().upper()


def fail(message: str) -> None:
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main() -> None:
    if not POLICY_PATH.is_file():
        fail("migration security manifest is missing")

    policy = json.loads(POLICY_PATH.read_text(encoding="utf-8-sig"))
    expected_project = policy.get("project_id")
    if expected_project != "progear-local-reconstruction":
        fail("manifest project id is not the isolated local reconstruction")

    if not MIGRATIONS.is_dir():
        fail("active migrations directory is missing")

    actual = {
        path.name: sha256(path)
        for path in MIGRATIONS.iterdir()
        if path.is_file() and path.suffix.lower() == ".sql"
    }
    expected_records = policy.get("active_migrations")
    if not isinstance(expected_records, list):
        fail("active_migrations must be an explicit ordered list")
    expected = {record.get("file"): record.get("sha256", "").upper() for record in expected_records}

    if len(expected_records) != policy.get("active_migration_count"):
        fail("manifest active migration count does not match its explicit inventory")
    if set(actual) != set(expected):
        missing = sorted(set(expected) - set(actual))
        unreviewed = sorted(set(actual) - set(expected))
        fail(f"active migration inventory differs; missing={missing}, unreviewed={unreviewed}")
    for name, expected_hash in expected.items():
        if not re.fullmatch(r"\d{8,}_.*\.sql", name):
            fail(f"active migration filename is invalid: {name}")
        if actual[name] != expected_hash:
            fail(f"checksum changed without a reviewed access-policy update: {name}")

    # The CLI only discovers *.sql files. Verify the superseded drafts still
    # exist byte-for-byte outside that active extension and have matching copies.
    for record in policy.get("superseded_drafts", []):
        draft = MIGRATIONS / record["file"]
        preserved = ROOT / record["preserved_copy"]
        if draft.suffix.lower() == ".sql":
            fail(f"superseded draft is discoverable as active SQL: {draft.name}")
        if not draft.is_file() or not preserved.is_file():
            fail(f"superseded draft or preserved copy is missing: {record['file']}")
        expected_hash = record["sha256"].upper()
        if sha256(draft) != expected_hash or sha256(preserved) != expected_hash:
            fail(f"superseded draft checksum mismatch: {record['file']}")

    reviewed = policy.get("reviewed_security_policies", [])
    required = {
        "20261216003_scoped_operational_and_rpc_access.sql",
        "20261216004_require_aal2_for_privileged_staff_rls.sql",
        "20261216006_revoke_staff_refresh_sessions.sql",
        "20261216007_fix_refresh_session_trigger_search_path.sql",
        "20261216009_attribute_inventory_and_purchase_actors.sql",
        "20261216010_capture_pos_fifo_cost_allocations.sql",
        "20261216011_transfer_fifo_cost_layers.sql",
        "20261216012_allow_partial_pos_cost_coverage.sql",
        "20261216013_add_purchase_updated_at.sql",
        "20261216014_fix_cancellation_reservation_release.sql",
    }
    reviewed_names = {item.get("migration") for item in reviewed}
    if not required.issubset(reviewed_names):
        fail("the explicit classifications for migrations 16003 and 16004 are incomplete")
    for item in reviewed:
        name = item.get("migration")
        if name not in actual or actual[name] != item.get("sha256", "").upper():
            fail(f"security policy checksum does not match active migration: {name}")
        if not any(key != "migration" and key != "sha256" and value for key, value in item.items()):
            fail(f"security policy has no object-level classification: {name}")

    object_manifest_hash = policy.get("database_object_access_manifest_sha256", "").upper()
    if not OBJECT_MANIFEST_PATH.is_file() or not re.fullmatch(r"[A-F0-9]{64}", object_manifest_hash):
        fail("reviewed database object access manifest or its pinned checksum is missing")
    if sha256(OBJECT_MANIFEST_PATH) != object_manifest_hash:
        fail("database object access manifest changed without updating the reviewed security policy")

    print(
        "PASS: pinned migration inventory and checksums match; "
        f"{len(actual)} active SQL files, "
        f"{len(policy.get('superseded_drafts', []))} preserved drafts excluded from CLI discovery."
    )
    print("PASS: explicit object-level classifications exist for security and financial-integrity migrations 16003, 16004, and 16006–16014.")
    print("PASS: reviewed effective-access manifest checksum is pinned; execute the local catalog checker for live privileges.")
    print("NOTE: New/modified migrations fail closed until their reviewed access policy and checksum are added.")


if __name__ == "__main__":
    main()
