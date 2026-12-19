"""Compare effective application-object privileges with a reviewed local manifest."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
TEMP_ROOT = Path(os.environ.get("TEMP", ""))
PROJECT = "progear-clean-reconstruction"
PROJECT_ROOT = (TEMP_ROOT / PROJECT).resolve()
SUPABASE_ROOT = PROJECT_ROOT / "supabase"
CONTAINER = f"supabase_db_{PROJECT}"
DB_PORT = "55422"
MANIFEST = ROOT / "supabase" / "security" / "database_object_access_manifest.json"
POLICY = ROOT / "supabase" / "security" / "migration_security_manifest.json"

QUERY = r"""
WITH roles(rolname) AS (VALUES ('anon'),('authenticated'),('service_role')),
schemas AS (
  SELECT n.oid,n.nspname,pg_get_userbyid(n.nspowner) owner,
    jsonb_object_agg(r.rolname,jsonb_build_object(
      'usage',has_schema_privilege(r.rolname,n.oid,'USAGE'),
      'create',has_schema_privilege(r.rolname,n.oid,'CREATE'))) AS effective
  FROM pg_namespace n CROSS JOIN roles r
  WHERE n.nspname IN ('public','omnispace_sync')
  GROUP BY n.oid,n.nspname,n.nspowner
),
relations AS (
 SELECT jsonb_build_object(
  'schema',n.nspname,'name',c.relname,'kind',c.relkind,
  'owner',pg_get_userbyid(c.relowner),'rls',c.relrowsecurity,
  'force_rls',c.relforcerowsecurity,
  'security_invoker',coalesce(c.reloptions @> ARRAY['security_invoker=true'],false),
  'effective',(
    SELECT jsonb_object_agg(r.rolname,jsonb_build_object(
      'select',has_table_privilege(r.rolname,c.oid,'SELECT'),
      'insert',has_table_privilege(r.rolname,c.oid,'INSERT'),
      'update',has_table_privilege(r.rolname,c.oid,'UPDATE'),
      'delete',has_table_privilege(r.rolname,c.oid,'DELETE'),
      'truncate',has_table_privilege(r.rolname,c.oid,'TRUNCATE'),
      'references',has_table_privilege(r.rolname,c.oid,'REFERENCES'),
      'trigger',has_table_privilege(r.rolname,c.oid,'TRIGGER')))
    FROM roles r),
  'columns',coalesce((
    SELECT jsonb_object_agg(a.attname,(
      SELECT jsonb_object_agg(r.rolname,jsonb_build_object(
        'select',has_column_privilege(r.rolname,c.oid,a.attnum,'SELECT'),
        'insert',has_column_privilege(r.rolname,c.oid,a.attnum,'INSERT'),
        'update',has_column_privilege(r.rolname,c.oid,a.attnum,'UPDATE'),
        'references',has_column_privilege(r.rolname,c.oid,a.attnum,'REFERENCES')))
      FROM roles r))
    FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
  ),'{}'::jsonb)) AS obj
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ('public','omnispace_sync') AND c.relkind IN ('r','p','v','m','S')
),
routines AS (
 SELECT jsonb_build_object(
   'schema',n.nspname,'signature',p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
   'owner',pg_get_userbyid(p.proowner),'kind',p.prokind,'security_definer',p.prosecdef,
   'volatility',p.provolatile,'returns_set',p.proretset,
   'effective',(
     SELECT jsonb_object_agg(r.rolname,has_function_privilege(r.rolname,p.oid,'EXECUTE'))
     FROM roles r)) AS obj
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname IN ('public','omnispace_sync')
),
memberships AS (
 WITH RECURSIVE walk(member,roleid,path) AS (
   SELECT m.member,m.roleid,ARRAY[m.member,m.roleid] FROM pg_auth_members m
   WHERE m.member IN ('anon'::regrole,'authenticated'::regrole,'service_role'::regrole)
   UNION ALL SELECT w.member,m.roleid,w.path||m.roleid FROM walk w
   JOIN pg_auth_members m ON m.member=w.roleid WHERE NOT m.roleid=ANY(w.path)
 ) SELECT coalesce(jsonb_agg(jsonb_build_object(
   'member',member::regrole::text,'inherited',roleid::regrole::text,
   'superuser',r.rolsuper,'bypass_rls',r.rolbypassrls)
   ORDER BY member::regrole::text,roleid::regrole::text),'[]'::jsonb) data
 FROM walk JOIN pg_roles r ON r.oid=roleid
)
SELECT jsonb_build_object(
 'format_version',1,'project_id','progear-clean-reconstruction',
 'schemas',(SELECT jsonb_agg(jsonb_build_object('name',nspname,'owner',owner,'effective',effective) ORDER BY nspname) FROM schemas),
 'relations',(SELECT coalesce(jsonb_agg(obj ORDER BY obj->>'schema',obj->>'name'),'[]'::jsonb) FROM relations),
 'routines',(SELECT coalesce(jsonb_agg(obj ORDER BY obj->>'schema',obj->>'signature'),'[]'::jsonb) FROM routines),
 'role_memberships',(SELECT data FROM memberships))::text;
"""


def run(args: list[str], *, capture: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, cwd=ROOT, text=True, capture_output=capture, check=False)


def require_local_target() -> None:
    if os.environ.get("PROGEAR_ENV") not in {"local", "test"}:
        raise SystemExit("Set PROGEAR_ENV=local before running the catalog access gate.")
    if not (SUPABASE_ROOT / "config.jsonc").is_file():
        raise SystemExit("The pinned clean local project configuration is missing.")
    if '"project_id"' not in (SUPABASE_ROOT / "config.jsonc").read_text(encoding="utf-8") or PROJECT not in (SUPABASE_ROOT / "config.jsonc").read_text(encoding="utf-8"):
        raise SystemExit("The local project configuration does not match the pinned project ID.")
    inspect = run(["docker", "inspect", "--format", "{{json .Config.Labels}}", CONTAINER])
    if inspect.returncode:
        raise SystemExit("The pinned clean local database container is not running.")
    labels = json.loads(inspect.stdout)
    workdir = Path(labels.get("com.supabase.cli.workdir", "")).resolve()
    if labels.get("com.supabase.cli.project") != PROJECT or workdir != PROJECT_ROOT:
        raise SystemExit("Docker project/workdir labels do not match the pinned clean local environment.")
    published = run(["docker", "port", CONTAINER, "5432/tcp"])
    if published.returncode or f":{DB_PORT}" not in published.stdout:
        raise SystemExit("The pinned local database port is not published as expected.")


def read_catalog() -> dict:
    require_local_target()
    result = run(["docker", "exec", CONTAINER, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres", "-c", QUERY])
    if result.returncode:
        raise SystemExit("Read-only catalog query failed; no database changes were made.")
    lines = [line for line in result.stdout.splitlines() if line.strip().startswith("{")]
    if len(lines) != 1:
        raise SystemExit("Catalog query did not return exactly one JSON document.")
    document = json.loads(lines[0])
    if document.get("project_id") != PROJECT:
        raise SystemExit("Catalog payload project identifier mismatch.")
    config = (SUPABASE_ROOT / "config.jsonc").read_text(encoding="utf-8")
    exposed = __import__("re").search(r'"schemas"\s*:\s*\[([^\]]*)\]', config, flags=__import__("re").S)
    if not exposed:
        raise SystemExit("Could not verify the local Data API exposed-schema list.")
    document["api_exposed_schemas"] = sorted(__import__("re").findall(r'"([^"\\]+)"', exposed.group(1)))
    return document


def canonical_hash(document: dict) -> str:
    payload = json.dumps(document, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(payload).hexdigest().upper()


def assert_catalog_match(expected: dict, actual: dict) -> None:
    if actual != expected:
        raise ValueError("effective object privileges, role membership, or exposed schemas differ from the reviewed manifest")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--write-baseline", action="store_true", help="write a reviewed baseline after local catalog review")
    args = parser.parse_args()
    actual = read_catalog()
    if args.write_baseline:
        MANIFEST.write_text(json.dumps(actual, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        digest = canonical_hash(actual)
        policy = json.loads(POLICY.read_text(encoding="utf-8"))
        policy["database_object_access_manifest_sha256"] = hashlib.sha256(MANIFEST.read_bytes()).hexdigest().upper()
        POLICY.write_text(json.dumps(policy, indent=2) + "\n", encoding="utf-8")
        print(f"Wrote local catalog baseline; canonical catalog SHA-256 {digest}.")
        print("Review this access manifest and checksum change before treating the gate as accepted.")
        return
    if not MANIFEST.is_file():
        raise SystemExit("Reviewed database object access manifest is missing.")
    expected = json.loads(MANIFEST.read_text(encoding="utf-8"))
    policy = json.loads(POLICY.read_text(encoding="utf-8"))
    expected_file_hash = policy.get("database_object_access_manifest_sha256", "").upper()
    actual_file_hash = hashlib.sha256(MANIFEST.read_bytes()).hexdigest().upper()
    if not expected_file_hash or actual_file_hash != expected_file_hash:
        raise SystemExit("Object access manifest checksum is missing or does not match the reviewed security policy.")
    try:
        assert_catalog_match(expected, actual)
    except ValueError:
        print("FAIL: effective catalog access differs from the reviewed object manifest.", file=sys.stderr)
        print(f"Expected: {len(expected.get('relations', []))} relations, {len(expected.get('routines', []))} routines.", file=sys.stderr)
        print(f"Actual:   {len(actual.get('relations', []))} relations, {len(actual.get('routines', []))} routines.", file=sys.stderr)
        raise SystemExit(1)
    print(f"PASS: effective privileges and classifications match for {len(actual['relations'])} relations and {len(actual['routines'])} routines across public and omnispace_sync.")


if __name__ == "__main__":
    main()
