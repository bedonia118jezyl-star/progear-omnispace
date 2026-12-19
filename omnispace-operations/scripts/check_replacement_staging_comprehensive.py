"""Compare replacement-stage PostgreSQL architecture to the accepted local baseline.

Hosted mode performs a management-plane identity preflight (project + organization)
before opening a DB connection, then one read-only catalog query. It never creates,
updates, deletes, sends email, or calls business RPCs. It deliberately returns
NOT VERIFIED for project-dashboard and behavioral requirements.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SQL = ROOT / "supabase" / "tests" / "replacement_staging_full_catalog_readonly.sql"
BASELINE = ROOT / "supabase" / "security" / "replacement_staging_architecture_manifest.json"
ACCESS_MANIFEST = ROOT / "supabase" / "security" / "database_object_access_manifest.json"
SECURITY_MANIFEST = ROOT / "supabase" / "security" / "migration_security_manifest.json"
REV2_DIR = ROOT / "supabase" / "omnispace_sync" / "v1.3-rev2"
OLD_STAGING = "corcfscscbttapyppyjy"
PRODUCTION = "chirlzxkhscwfjhkwqug"
EXPECTED_PROJECT = "ProGear-Staging-v2"
EXPECTED_ORG = "Ashie"
EXPECTED_REGION = "ap-northeast-1"
CLI = ["npx", "--yes", "supabase@3.6.0"]
PINNED_BASELINE_SHA256 = "6FB873708CEEE85F55D2B2D7A04C127239B12A26343A58265165C12E03103157"
FROZEN_HASHES = {
    "seed_progear_36_month_operations.sql": "CA2091640FA1423CB6BA785B4C1E1A71C423DEFE7A25E96A23013AC7C2833A21",
    "progear_approved_staff_roster_seed.sql": "AD5440E0190DC83F8023C9603A68E730BF6FDE654042C8BFD6A186BC0205AAFB",
    "validate_progear_36_month_operations.sql": "3928E37427D9443B88A2965C17D7568915C804D4511D12F53AA9E8D876ECD94F",
    "seed_progear_36_months.sql": "F1FA9FA50A64018E11C87F706B54098B6C60443F3EADF6F806DEF817EFC58850",
}


def command(args: list[str], *, timeout: int = 180) -> subprocess.CompletedProcess[str]:
    if os.name == "nt":
        return subprocess.run(subprocess.list2cmdline(args), cwd=ROOT, capture_output=True, text=True, timeout=timeout, shell=True)
    return subprocess.run(args, cwd=ROOT, capture_output=True, text=True, timeout=timeout)


def cli(args: list[str], *, timeout: int = 180) -> subprocess.CompletedProcess[str]:
    return command(CLI + args, timeout=timeout)


def decode_json(text: str) -> Any:
    decoder = json.JSONDecoder()
    for i, ch in enumerate(text):
        if ch not in "[{":
            continue
        try:
            value, _ = decoder.raw_decode(text[i:])
            if isinstance(value, (dict, list)):
                return value
        except json.JSONDecodeError:
            continue
    raise ValueError("CLI did not return recognized JSON")


def all_dicts(value: Any):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from all_dicts(child)
    elif isinstance(value, list):
        for child in value:
            yield from all_dicts(child)


def rows_for_project(payload: Any) -> list[dict[str, Any]]:
    return [d for d in all_dicts(payload)
            if (d.get("id") or d.get("ref") or d.get("project_ref"))
            and d.get("name") and (d.get("region") or d.get("region_name"))]


def rows_for_org(payload: Any) -> list[dict[str, Any]]:
    return [d for d in all_dicts(payload) if d.get("id") and d.get("name")]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest().upper()


def normalize_definitions(value: Any) -> Any:
    if isinstance(value, dict):
        result = {}
        for key, child in value.items():
            if isinstance(child, str) and (key == "definition" or key.endswith("_definition")):
                raw = child.encode("utf-8")
                result[key] = {"sha256": sha256_bytes(raw), "utf8_bytes": len(raw)}
            else:
                result[key] = normalize_definitions(child)
        return result
    if isinstance(value, list):
        return [normalize_definitions(x) for x in value]
    return value


def parse_query_output(stdout: str, stderr: str) -> tuple[str, dict[str, Any]]:
    evidence = stdout + "\n" + stderr
    target = next((line.strip() for line in evidence.splitlines() if "Target:" in line), "")
    payload = decode_json(stdout)
    rows = payload.get("rows") if isinstance(payload, dict) else None
    if not rows or not isinstance(rows[0].get("snapshot"), dict):
        raise ValueError("Read-only query result has no catalog snapshot")
    return target, normalize_definitions(rows[0]["snapshot"])


def ensure_cli_and_sources() -> list[str]:
    problems: list[str] = []
    ver = cli(["--version"])
    if ver.returncode or ver.stdout.strip() != "3.6.0":
        return ["Pinned Supabase CLI 3.6.0 is unavailable."]
    py = ROOT / ".venv" / "Scripts" / "python.exe"
    if not py.is_file():
        return ["Repository Python environment is missing."]
    gate = command([str(py), str(ROOT / "scripts" / "check_migration_security_gate.py")])
    if gate.returncode:
        problems.append("Authoritative migration security/checksum gate failed.")
    for name, expected in FROZEN_HASHES.items():
        path = ROOT / "supabase" / name
        if not path.is_file() or sha256_bytes(path.read_bytes()) != expected:
            problems.append(f"Frozen artifact checksum differs: {name}.")
    versions = (REV2_DIR / "VERSIONS.md")
    if not versions.is_file():
        problems.append("v1.3-rev2 VERSIONS.md is missing.")
    else:
        checked = 0
        for line in versions.read_text(encoding="utf-8").splitlines():
            m = re.match(r"^\| `([^`]+)` \| `([0-9a-fA-F]{64})` \|", line)
            if not m:
                continue
            p = REV2_DIR / m.group(1)
            checked += 1
            if not p.is_file() or sha256_bytes(p.read_bytes()) != m.group(2).upper():
                problems.append(f"v1.3-rev2 package checksum differs: {m.group(1)}.")
        if checked != 13:
            problems.append(f"Expected 13 v1.3-rev2 checksums, found {checked}.")
    return problems


def local_target_guard(workdir: Path) -> None:
    expected = Path(os.environ.get("TEMP", "")) / "progear-clean-reconstruction"
    expected = expected.resolve()
    if workdir.resolve() != expected:
        raise ValueError("Local mode accepts only TEMP\\progear-clean-reconstruction.")
    config = workdir / "supabase" / "config.jsonc"
    if not config.is_file() or '"project_id": "progear-clean-reconstruction"' not in config.read_text(encoding="utf-8"):
        raise ValueError("Pinned clean local config identity check failed.")
    docker = Path("C:/Program Files/Docker/Docker/resources/bin/docker.exe")
    if not docker.is_file():
        raise ValueError("Docker CLI is unavailable for local target-label verification.")
    name = "supabase_db_progear-clean-reconstruction"
    inspected = command([str(docker), "inspect", "--format", "{{json .Config.Labels}}", name])
    if inspected.returncode:
        raise ValueError("Pinned clean local database container is not running.")
    labels = json.loads(inspected.stdout)
    if labels.get("com.supabase.cli.project") != "progear-clean-reconstruction" or Path(labels.get("com.supabase.cli.workdir", "")).resolve() != expected:
        raise ValueError("Docker project/workdir labels do not match the pinned local baseline.")
    published = command([str(docker), "port", name, "5432/tcp"])
    if published.returncode or ":55422" not in published.stdout:
        raise ValueError("Pinned local PostgreSQL port verification failed.")


def verify_manifest_pin() -> None:
    if PINNED_BASELINE_SHA256.startswith("__"):
        raise ValueError("Semantic baseline checksum has not been pinned in this verifier.")
    if not BASELINE.is_file() or sha256_bytes(BASELINE.read_bytes()) != PINNED_BASELINE_SHA256:
        raise ValueError("Semantic baseline is missing or its pinned checksum changed.")
    policy = json.loads(SECURITY_MANIFEST.read_text(encoding="utf-8"))
    access_hash = sha256_bytes(ACCESS_MANIFEST.read_bytes())
    if access_hash != policy.get("database_object_access_manifest_sha256", "").upper():
        raise ValueError("Existing accepted access-manifest pin is invalid.")


def query(workdir: Path, project_ref: str | None = None) -> tuple[str, dict[str, Any]]:
    args = ["db", "query"]
    if project_ref:
        args.append(f"--remote={project_ref}")
    args += ["--workdir", str(workdir), "--read-only", "--output", "json", "--file", str(SQL)]
    result = cli(args, timeout=240)
    if result.returncode:
        raise ValueError("Read-only catalog query failed; raw CLI output suppressed.")
    return parse_query_output(result.stdout, result.stderr)


def expected_migration_versions() -> list[str]:
    manifest = json.loads(SECURITY_MANIFEST.read_text(encoding="utf-8"))
    return sorted(Path(x["file"]).name.split("_", 1)[0] for x in manifest["active_migrations"])


def store_baseline(snapshot: dict[str, Any], target: str) -> None:
    access_hash = sha256_bytes(ACCESS_MANIFEST.read_bytes())
    policy = json.loads(SECURITY_MANIFEST.read_text(encoding="utf-8"))
    clean = copy.deepcopy(snapshot)
    extension_inventory = clean.pop("installed_extensions", [])
    operational = clean.pop("operational_row_counts", {})
    document = {
        "format_version": 1,
        "baseline_status": "CANDIDATE_FROM_PINNED_ACCEPTED_LOCAL_RECONSTRUCTION_REQUIRES_OWNER_REVIEW",
        "created_at_utc": datetime.now(timezone.utc).isoformat(),
        "source_project_id": "progear-clean-reconstruction",
        "source_target": target,
        "source_server_major": snapshot.get("server_version_num", 0) // 10000,
        "source_migration_security_manifest_sha256": sha256_bytes(SECURITY_MANIFEST.read_bytes()),
        "source_access_manifest_sha256": access_hash,
        "active_migration_versions": expected_migration_versions(),
        "candidate_architecture": clean,
        "managed_extension_inventory_diagnostic_only": extension_inventory,
        "local_operational_counts_diagnostic_only": operational,
        "excluded_managed_differences": {
            "schemas": ["auth", "storage", "realtime", "graphql", "graphql_public", "extensions", "supabase_migrations", "pg_catalog", "information_schema"],
            "extension_owned_objects": "Excluded by PostgreSQL extension dependency classification and listed only through extension inventory.",
            "project_dashboard": "Data API, exposed schemas, Auth provider/password/MFA settings, SMTP and project plan are not represented in SQL catalog comparison.",
            "platform_extensions": "Version/name inventory is diagnostic; any required extension mismatch is NOT VERIFIED pending platform compatibility review.",
            "managed_roles": "Only effective privileges, relevant role membership paths and application-relevant default ACLs are compared. Managed role internals outside those checks are not claimed equal.",
        },
        "operational_tables_required_empty": sorted(operational),
    }
    BASELINE.parent.mkdir(parents=True, exist_ok=True)
    temp = BASELINE.with_suffix(".json.tmp")
    temp.write_text(json.dumps(document, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    temp.replace(BASELINE)
    print(f"Wrote candidate local semantic baseline: {BASELINE}")
    print("This generated candidate is not owner-approved for hosted acceptance until its checksum is reviewed and pinned.")


def diff_paths(a: Any, b: Any, path: str = "snapshot") -> list[str]:
    if type(a) is not type(b):
        return [path]
    if isinstance(a, dict):
        out = []
        for key in sorted(set(a) | set(b)):
            if key not in a or key not in b:
                out.append(f"{path}.{key}")
            else:
                out.extend(diff_paths(a[key], b[key], f"{path}.{key}"))
        return out
    if isinstance(a, list):
        if len(a) != len(b):
            return [path + "[length]"]
        out = []
        for index, (x, y) in enumerate(zip(a, b)):
            out.extend(diff_paths(x, y, f"{path}[{index}]"))
        return out
    return [] if a == b else [path]


def compare_access_manifest(snapshot: dict[str, Any]) -> list[str]:
    expected = json.loads(ACCESS_MANIFEST.read_text(encoding="utf-8"))
    issues: list[str] = []
    actual_rel = {(x["schema"], x["name"], x["kind"]): x for x in snapshot.get("relations", [])}
    expected_rel = {(x["schema"], x["name"], x["kind"]): x for x in expected.get("relations", [])}
    if actual_rel.keys() != expected_rel.keys():
        issues.append("application relation/sequence/view inventory differs from accepted access manifest")
    for key in actual_rel.keys() & expected_rel.keys():
        a, e = actual_rel[key], expected_rel[key]
        for field in ("owner", "rls", "force_rls", "security_invoker"):
            if a.get(field) != e.get(field):
                issues.append(f"effective-access mismatch at {key[0]}.{key[1]}.{field}")
        if a.get("effective_privileges") != e.get("effective"):
            issues.append(f"effective-access mismatch at {key[0]}.{key[1]}.privileges")
        actual_cols = {x["name"]: x.get("effective_privileges", {}) for x in a.get("columns", [])}
        if actual_cols != e.get("columns", {}):
            issues.append(f"column effective-privilege mismatch at {key[0]}.{key[1]}")
    actual_fun = {(x["schema"], x["signature"]): x for x in snapshot.get("routines", [])}
    expected_fun = {(x["schema"], x["signature"]): x for x in expected.get("routines", [])}
    if actual_fun.keys() != expected_fun.keys():
        issues.append("application routine inventory differs from accepted access manifest")
    for key in actual_fun.keys() & expected_fun.keys():
        a, e = actual_fun[key], expected_fun[key]
        for field in ("owner", "kind", "security_definer", "volatility", "returns_set"):
            if a.get(field) != e.get(field):
                issues.append(f"routine access/definition-class mismatch at {key[0]}.{key[1]}.{field}")
        if a.get("effective_privileges") != e.get("effective"):
            issues.append(f"routine access/definition-class mismatch at {key[0]}.{key[1]}.privileges")
    actual_schemas = {x["schema"]: x for x in snapshot.get("application_schemas", [])}
    expected_schemas = {x["name"]: x for x in expected.get("schemas", [])}
    if set(actual_schemas) != set(expected_schemas):
        issues.append("application schema inventory differs from accepted access manifest")
    for name in actual_schemas.keys() & expected_schemas.keys():
        if actual_schemas[name].get("owner") != expected_schemas[name].get("owner") or actual_schemas[name].get("effective_privileges") != expected_schemas[name].get("effective"):
            issues.append(f"schema owner/effective-privilege mismatch at {name}")
    return issues


def search_path_issues(snapshot: dict[str, Any]) -> list[str]:
    schema_map = {x["schema"]: x for x in snapshot.get("application_schemas", [])}
    issues = []
    allowed = {"pg_catalog", "public", "omnispace_sync"}
    for routine in snapshot.get("routines", []):
        if not routine.get("security_definer"):
            continue
        settings = routine.get("config") or []
        entry = next((s for s in settings if s.lower().startswith("search_path=")), None)
        if entry is None:
            issues.append(f"security-definer function has no pinned search_path: {routine['schema']}.{routine['signature']}")
            continue
        raw = entry.split("=", 1)[1].strip()
        raw = raw.strip('"')
        tokens = [x.strip().strip('"').lower() for x in raw.split(",") if x.strip()]
        if not tokens:
            continue  # explicitly empty path: pg_catalog only
        if tokens[0] != "pg_catalog" or any(x not in allowed for x in tokens):
            issues.append(f"security-definer search_path is not in the approved fixed-path set: {routine['schema']}.{routine['signature']}")
            continue
        for schema in set(tokens) - {"pg_catalog"}:
            info = schema_map.get(schema)
            if not info:
                issues.append(f"security-definer search_path schema cannot be privilege-checked: {routine['schema']}.{routine['signature']}")
            elif any(info.get("effective_privileges", {}).get(role, {}).get("create", True) for role in ("anon", "authenticated")):
                issues.append(f"security-definer search_path contains a client-creatable schema: {routine['schema']}.{routine['signature']}")
    return issues


def behavioral_catalog_issues(snapshot: dict[str, Any]) -> list[str]:
    issues = []
    if snapshot.get("migration_versions") != expected_migration_versions():
        issues.append("migration ledger missing/unexpected versions")
    for table, count in snapshot.get("operational_row_counts", {}).items():
        if count != 0:
            issues.append(f"operational table is not empty: {table} ({count} rows)")
    if snapshot.get("operational_row_counts") is None:
        issues.append("operational emptiness could not be verified")
    allowed_user = next((r for r in snapshot.get("relations", []) if r.get("schema") == "omnispace_sync" and r.get("name") == "allowed_user"), None)
    if not allowed_user:
        issues.append("OmniSpace sync allowlist table is missing")
    else:
        # The count is queried separately in SQL without returning user identifiers.
        if snapshot.get("sync_allowlist_count") not in (0, None):
            issues.append("OmniSpace sync allowlist is not empty")
    for fn in snapshot.get("routines", []):
        if fn.get("is_trigger_function") and any(fn.get("effective_privileges", {}).get(role, True) for role in ("anon", "authenticated")):
            issues.append(f"trigger function is executable by a client role: {fn['schema']}.{fn['signature']}")
    return issues


def canonical_for_compare(snapshot: dict[str, Any]) -> dict[str, Any]:
    c = copy.deepcopy(snapshot)
    c.pop("operational_row_counts", None)
    c.pop("installed_extensions", None)
    c.pop("server_version_num", None)
    return c


def self_test(document: dict[str, Any]) -> int:
    baseline = document["candidate_architecture"]
    if diff_paths(baseline, copy.deepcopy(baseline)):
        print("FAIL: positive self-test did not match baseline.")
        return 2
    print("PASS: positive canonical snapshot matches itself.")
    tests = []
    altered = copy.deepcopy(baseline); altered["migration_versions"].pop(); tests.append(("migration version", altered))
    altered = copy.deepcopy(baseline); altered["relations"][0]["columns"][0]["type"] += "_fault"; tests.append(("column semantic definition", altered))
    altered = copy.deepcopy(baseline); altered["policies"][0]["name"] += "_fault"; tests.append(("RLS policy inventory", altered))
    altered = copy.deepcopy(baseline); altered["relations"][0]["effective_privileges"]["authenticated"]["select"] = not altered["relations"][0]["effective_privileges"]["authenticated"]["select"]; tests.append(("effective privilege", altered))
    altered = copy.deepcopy(baseline); altered["event_triggers"][0]["enabled"] = "D" if altered["event_triggers"][0]["enabled"] != "D" else "O"; tests.append(("event trigger state", altered))
    for label, candidate in tests:
        if not diff_paths(baseline, candidate):
            print(f"FAIL: deliberate {label} fault was not detected.")
            return 2
        print(f"PASS: deliberate {label} fault detected.")
    valid = dict(ref="abcdefghijklmnopqrst", project_name=EXPECTED_PROJECT, organization=EXPECTED_ORG, region=EXPECTED_REGION, authorized=True, accepted_baseline=PINNED_BASELINE_SHA256, confirmed_empty=True)
    if validate_target_request(**valid):
        print("FAIL: valid replacement target fixture was rejected.")
        return 2
    for bad in [dict(valid, ref=OLD_STAGING), dict(valid, ref=PRODUCTION), dict(valid, ref="invalid"),
                dict(valid, project_name="wrong"), dict(valid, organization="wrong"), dict(valid, region="wrong"), dict(valid, authorized=False), dict(valid, accepted_baseline="wrong"), dict(valid, confirmed_empty=False)]:
        if not validate_target_request(**bad):
            print("FAIL: invalid target/authorization fixture was accepted.")
            return 2
    print("PASS: project-ref, project-name, organization, region and explicit authorization guards.")
    fixture_project = {"id": valid["ref"], "name": EXPECTED_PROJECT, "region": EXPECTED_REGION, "organization_id": "org-fixture", "status": "ACTIVE_HEALTHY"}
    fixture_org = [{"id": "org-fixture", "name": EXPECTED_ORG}]
    if validate_project_metadata(valid["ref"], fixture_project, fixture_org)["ref"] != valid["ref"]:
        print("FAIL: matching pre-connection identity fixture was rejected.")
        return 2
    for key, value in [("name", "wrong"), ("region", "wrong"), ("id", OLD_STAGING), ("organization_id", "wrong"), ("status", "INACTIVE")]:
        mutated = dict(fixture_project, **{key: value})
        try:
            validate_project_metadata(valid["ref"], mutated, fixture_org)
        except ValueError:
            continue
        print(f"FAIL: mismatched project metadata fixture was accepted ({key}).")
        return 2
    print("PASS: pre-query project/org identity mismatch fixtures are rejected.")
    print("PASS: local fixtures were modified in memory only; no database objects or records changed.")
    return 0


def extract_rows(payload: Any) -> list[dict[str, Any]]:
    for d in all_dicts(payload):
        for key in ("projects", "data", "organizations", "orgs"):
            if isinstance(d.get(key), list):
                found = [x for x in d[key] if isinstance(x, dict)]
                if found:
                    return found
    return [x for x in payload if isinstance(x, dict)] if isinstance(payload, list) else []


def verify_host_identity(ref: str) -> dict[str, str]:
    # Platform metadata checks execute before the database query.
    project_result = cli(["projects", "list", "--output-format", "json"], timeout=120)
    org_result = cli(["orgs", "list", "--output-format", "json"], timeout=120)
    if project_result.returncode or org_result.returncode:
        raise ValueError("Pre-connection project/organization metadata verification failed; database was not queried.")
    projects = extract_rows(decode_json(project_result.stdout + "\n" + project_result.stderr))
    matches = [p for p in projects if (p.get("id") or p.get("ref") or p.get("project_ref")) == ref]
    if len(matches) != 1:
        raise ValueError("Exact replacement ref was not uniquely returned by the pre-connection project list.")
    return validate_project_metadata(ref, matches[0], rows_for_org(decode_json(org_result.stdout + "\n" + org_result.stderr)))


def validate_target_request(ref: str, project_name: str, organization: str, region: str, authorized: bool, accepted_baseline: str, confirmed_empty: bool) -> str | None:
    if not re.fullmatch(r"[a-z0-9]{20}", ref) or ref in {OLD_STAGING, PRODUCTION}:
        return "explicit valid replacement reference required; old staging and production are forbidden"
    if project_name != EXPECTED_PROJECT or organization != EXPECTED_ORG or region != EXPECTED_REGION:
        return "exact replacement project name, organization and region are required"
    if not authorized:
        return "explicit hosted read-only authorization is required"
    if accepted_baseline.upper() != PINNED_BASELINE_SHA256:
        return "owner must confirm the exact pinned semantic baseline SHA-256 before hosted read-only use"
    if not confirmed_empty:
        return "confirm the pre-Admin, pre-data acceptance point"
    return None


def validate_project_metadata(ref: str, p: dict[str, Any], orgs: list[dict[str, Any]]) -> dict[str, str]:
    project_ref = p.get("ref") or p.get("project_ref") or p.get("id")
    name = p.get("name")
    region = p.get("region") or p.get("region_name")
    org_id = p.get("organization_id") or p.get("org_id")
    org_slug = p.get("organization_slug") or p.get("org_slug")
    status = str(p.get("status") or p.get("state") or "").upper()
    if project_ref != ref or name != EXPECTED_PROJECT or region != EXPECTED_REGION or not org_id:
        raise ValueError("Project metadata does not match the exact expected reference, name, region and organization; database was not queried.")
    if status and not status.startswith("ACTIVE"):
        raise ValueError("Replacement project is not active/healthy; database was not queried.")
    org = next((o for o in orgs if o.get("id") == org_id), None)
    if not org or str(org.get("name", "")).casefold() != EXPECTED_ORG.casefold():
        raise ValueError("Project organization could not be confirmed as Ashie before database access.")
    if org_slug and org.get("slug") and org_slug != org.get("slug"):
        raise ValueError("Project organization slug and organization list disagree; database was not queried.")
    return {"ref": ref, "name": name, "region": region, "organization": org["name"], "status": status or "not provided by CLI"}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    group = ap.add_mutually_exclusive_group(required=True)
    group.add_argument("--build-local-baseline", action="store_true")
    group.add_argument("--verify-local", action="store_true")
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--hosted", action="store_true")
    ap.add_argument("--local-workdir")
    ap.add_argument("--project-ref")
    ap.add_argument("--project-name")
    ap.add_argument("--organization")
    ap.add_argument("--region")
    ap.add_argument("--authorize-hosted-readonly", action="store_true")
    ap.add_argument("--accept-semantic-baseline-sha256", help="Owner acceptance of the exact semantic manifest checksum")
    ap.add_argument("--confirm-empty-operational-data", action="store_true")
    ap.add_argument("--replace-local-baseline", action="store_true", help="Replace an existing candidate only from the pinned clean local stack.")
    args = ap.parse_args()

    if args.self_test:
        try:
            verify_manifest_pin()
            doc = json.loads(BASELINE.read_text(encoding="utf-8"))
            return self_test(doc)
        except Exception as exc:
            print(f"FAIL: self-test prerequisites: {exc}")
            return 2

    source_issues = ensure_cli_and_sources()
    if source_issues:
        for problem in source_issues:
            print(f"FAIL: {problem}")
        return 2

    if args.build_local_baseline or args.verify_local:
        if args.replace_local_baseline and not args.build_local_baseline:
            print("FAIL: --replace-local-baseline is valid only with --build-local-baseline.")
            return 2
        if not args.local_workdir:
            print("FAIL: explicit local baseline workdir required.")
            return 2
        try:
            local = Path(args.local_workdir).resolve()
            local_target_guard(local)
            target, snapshot = query(local)
            if "Target: local stack (127.0.0.1:55422)" not in target:
                raise ValueError("CLI did not report the pinned clean-local target.")
            if args.build_local_baseline:
                if BASELINE.exists() and not args.replace_local_baseline:
                    raise ValueError("Baseline already exists; refusing overwrite.")
                if snapshot.get("migration_versions") != expected_migration_versions():
                    raise ValueError("Clean local ledger is not exactly the 64 active versions.")
                access_issues = compare_access_manifest(snapshot)
                if access_issues:
                    raise ValueError("Clean local snapshot does not match the accepted access manifest: " + access_issues[0])
                store_baseline(snapshot, target)
                return 0
            verify_manifest_pin()
            document = json.loads(BASELINE.read_text(encoding="utf-8"))
            return report_comparison(snapshot, document, hosted=False)
        except Exception as exc:
            print(f"FAIL: local verification stopped safely: {exc}")
            return 2

    # Hosted mode: validate all requested intent before any CLI/API connection.
    ref = args.project_ref or ""
    target_error = validate_target_request(ref, args.project_name or "", args.organization or "", args.region or "", args.authorize_hosted_readonly, args.accept_semantic_baseline_sha256 or "", args.confirm_empty_operational_data)
    if target_error:
        print(f"FAIL: {target_error}; no request made.")
        return 2
    try:
        verify_manifest_pin()
        identity = verify_host_identity(ref)
        print("PASS: management-plane project identity verified before DB connection: " + json.dumps(identity, sort_keys=True))
        target, snapshot = query(ROOT, ref)
        if "local stack" in target.casefold():
            raise ValueError("CLI reported a local target after hosted identity verification; results rejected.")
        print(f"Read-only DB target evidence: {target}")
        document = json.loads(BASELINE.read_text(encoding="utf-8"))
        return report_comparison(snapshot, document, hosted=True)
    except Exception as exc:
        print(f"FAIL: hosted verification stopped safely: {exc}")
        return 2


def report_comparison(snapshot: dict[str, Any], document: dict[str, Any], *, hosted: bool) -> int:
    baseline = document.get("candidate_architecture")
    issues: list[str] = []
    managed_unverified = False
    expected_versions = expected_migration_versions()
    if snapshot.get("migration_versions") == expected_versions and expected_versions == document.get("active_migration_versions"):
        print(f"PASS: migration ledger exactly matches {len(expected_versions)} authoritative versions.")
    else:
        issues.append("migration ledger does not exactly match authoritative 64-version list")
    source_major = document.get("source_server_major")
    actual_major = snapshot.get("server_version_num", 0) // 10000
    if actual_major == source_major:
        print(f"PASS: PostgreSQL major version matches accepted local baseline ({actual_major}).")
    else:
        issues.append(f"PostgreSQL major version {actual_major} differs from accepted local major {source_major}; compatibility not established")
    semantic_diffs = diff_paths(canonical_for_compare(baseline), canonical_for_compare(snapshot))
    if semantic_diffs:
        issues.extend(["semantic catalog mismatch at " + p for p in semantic_diffs[:40]])
    else:
        print("PASS: application schemas, relations, types, columns, definition fingerprints, constraints, indexes, sequences, triggers, views, RLS policies, ACLs, routines, defaults and event-trigger semantics match the pinned local baseline.")
    access_issues = compare_access_manifest(snapshot)
    if access_issues:
        issues.extend(access_issues[:40])
    else:
        print("PASS: effective relation, column, routine, schema and inherited role access matches the checksum-pinned accepted access manifest, including service_role.")
    path_issues = search_path_issues(snapshot)
    if path_issues:
        issues.extend(path_issues)
    else:
        print("PASS: all SECURITY DEFINER routines use a fixed, reviewed search_path; client-creatable schemas are excluded.")
    for routine in snapshot.get("routines", []):
        if routine.get("is_trigger_function") and any(routine.get("effective_privileges", {}).get(role, True) for role in ("anon", "authenticated")):
            issues.append("client EXECUTE is granted to trigger function " + routine["schema"] + "." + routine["signature"])
    if snapshot.get("sync_allowlist_count") == 0:
        print("PASS: OmniSpace synchronization allowlist is empty.")
    else:
        issues.append("OmniSpace synchronization allowlist is missing or nonempty")
    counts = snapshot.get("operational_row_counts", {})
    nonempty = {name: count for name, count in counts.items() if count != 0}
    if not nonempty and len(counts) == len(document.get("operational_tables_required_empty", [])):
        print(f"PASS: all {len(counts)} required business/operational tables are empty before Admin bootstrap and data initialization.")
    else:
        issues.append("business/operational tables missing or nonempty: " + json.dumps(nonempty or {"missing_count_check": len(counts)}))
    ext_baseline = document.get("managed_extension_inventory_diagnostic_only", [])
    if snapshot.get("installed_extensions") == ext_baseline:
        print("PASS: managed extension inventory matches local diagnostic baseline.")
    else:
        print("NOT VERIFIED: managed extension inventory differs; classify against new-project platform baseline before acceptance.")
        managed_unverified = True
    if issues:
        for item in issues:
            print("FAIL: " + item)
        print("OVERALL: FAIL - architecture acceptance criteria did not pass.")
        return 1
    if not hosted:
        print("PASS: local architecture catalog verification complete. No hosted project or dashboard was accessed.")
        print("NOT VERIFIED: hosted dashboard settings and behavior remain future replacement-project acceptance gates.")
        return 0
    print("NOT VERIFIED: dashboard Data API/exposed schemas, Auth/email settings, platform MFA, and behavioral Auth/RLS/application tests require separate dashboard and authorized behavioral verification.")
    if managed_unverified:
        print("NOT VERIFIED: managed extension differences require platform compatibility review.")
    print("OVERALL: ARCHITECTURE CATALOG PASS; full replacement acceptance remains NOT VERIFIED until dashboard and behavioral gates pass.")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
