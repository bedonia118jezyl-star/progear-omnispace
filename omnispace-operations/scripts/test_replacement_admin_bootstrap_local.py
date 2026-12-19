"""Stateful first-Admin acceptance on the dedicated RS-02 local stack only.

Requires RS02_TEST_API_URL, RS02_TEST_ANON_KEY, RS02_TEST_SERVICE_ROLE_KEY,
and RS02_TEST_LOCAL_WORKDIR from the local Supabase CLI status output. Refuses
non-loopback API URLs, a nonmatching project label, or a nonempty database.
It creates a disposable local Auth identity and leaves that record in the
dedicated temporary test database; it never connects to hosted Supabase.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

import httpx
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError
from supabase import create_client

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))

PROJECT_ID = os.environ.get("RS02_TEST_PROJECT_ID", "progear-rs02-auth-prep-20261217")
CONTAINER = f"supabase_db_{PROJECT_ID}"
API_PORT = int(os.environ.get("RS02_TEST_API_PORT", "65321"))
EXPECTED_WORKDIR = Path(os.environ.get("RS02_TEST_LOCAL_WORKDIR", "")).resolve()
API_URL = os.environ.get("RS02_TEST_API_URL", "").rstrip("/")
ANON_KEY = os.environ.get("RS02_TEST_ANON_KEY", "")
SERVICE_KEY = os.environ.get("RS02_TEST_SERVICE_ROLE_KEY", "")


def require_local_target() -> None:
    parsed = urlparse(API_URL)
    if parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "localhost"} or parsed.port != API_PORT:
        raise SystemExit("FAIL: test API URL must be the RS-02 loopback endpoint.")
    if not ANON_KEY or not SERVICE_KEY or not EXPECTED_WORKDIR.is_dir():
        raise SystemExit("FAIL: local-only test inputs are incomplete.")
    result = subprocess.run(
        ["docker", "inspect", "--format", "{{json .Config.Labels}}", CONTAINER],
        capture_output=True, text=True, check=False,
    )
    if result.returncode:
        raise SystemExit("FAIL: isolated test database container is unavailable.")
    labels = json.loads(result.stdout)
    project = labels.get("com.supabase.cli.project")
    actual_workdir = Path(labels.get("com.supabase.cli.workdir", "")).resolve()
    if project != PROJECT_ID or actual_workdir != EXPECTED_WORKDIR:
        raise SystemExit("FAIL: container project/workdir identity mismatch.")


def psql(sql: str) -> str:
    result = subprocess.run(
        ["docker", "exec", CONTAINER, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
         "-U", "postgres", "-d", "postgres", "-c", sql],
        capture_output=True, text=True, check=False,
    )
    if result.returncode:
        raise RuntimeError("Local catalog operation failed; details suppressed.")
    return (result.stdout + result.stderr).strip()


def totp(secret: str) -> str:
    key = base64.b32decode(secret.upper() + "=" * ((8 - len(secret) % 8) % 8))
    counter = int(time.time() // 30).to_bytes(8, "big")
    digest = hmac.new(key, counter, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = (int.from_bytes(digest[offset:offset + 4], "big") & 0x7FFFFFFF) % 1_000_000
    return f"{code:06d}"


def main() -> None:
    require_local_target()
    counts = psql(
        "SELECT (SELECT count(*) FROM public.staff)::text || ':' || "
        "(SELECT count(*) FROM public.customers)::text || ':' || "
        "(SELECT count(*) FROM auth.users)::text"
    )
    service = create_client(API_URL, SERVICE_KEY)
    test_email = "rs02-bootstrap-" + os.urandom(5).hex() + "@example.com"
    test_password = "R5-" + os.urandom(24).hex() + "-Aa9!"
    metadata = {"account_type": "staff", "full_name": "RS-02 Local Admin"}

    if counts == "0:0:0":
        invitation = service.auth.admin.invite_user_by_email(
            test_email,
            {"data": metadata, "redirect_to": "http://127.0.0.1:3004/staff/accept-invitation"},
        )
        user = getattr(invitation, "user", None)
        if not user or not getattr(user, "id", None):
            raise SystemExit("FAIL: Auth Admin invitation did not create a user.")
        service.auth.admin.update_user_by_id(
            user.id, {"email_confirm": True, "password": test_password}
        )
        staff_result = service.table("staff").insert({
            "full_name": metadata["full_name"],
            "email": test_email,
            "role": "Admin",
            "job_title": "Administrator",
            "location_id": None,
            "employment_start_date": time.strftime("%Y-%m-%d"),
            "employment_end_date": None,
            "is_active": True,
            "provisioning_status": "invited",
            "access_status": "active",
            "auth_user_id": user.id,
        }).execute()
        staff = staff_result.data[0]
        event_result = service.table("staff_account_events").insert({
            "actor_staff_id": None,
            "target_staff_id": staff["id"],
            "event_type": "invited",
            "details": {"source": "replacement_initial_admin_bootstrap", "test": "RS02"},
        }).execute()
        if not event_result.data:
            raise SystemExit("FAIL: initial bootstrap audit event was not recorded.")
    elif counts == "1:0:1":
        users = service.auth.admin.list_users()
        candidates = [
            candidate for candidate in users
            if (candidate.user_metadata or {}).get("account_type") == "staff"
            and (candidate.user_metadata or {}).get("full_name") == metadata["full_name"]
            and candidate.email and candidate.email.startswith("rs02-bootstrap-")
        ]
        if len(candidates) != 1:
            raise SystemExit("FAIL: partial bootstrap does not have exactly one expected local identity.")
        user = candidates[0]
        linked = service.table("staff").select("*").eq("auth_user_id", user.id).execute().data
        if len(linked) != 1 or linked[0]["role"] != "Admin" or linked[0]["location_id"] is not None:
            raise SystemExit("FAIL: partial bootstrap is not safely linked to one organization-wide Admin row.")
        staff = linked[0]
        initial_events = service.table("staff_account_events").select(
            "id", count="exact"
        ).eq("target_staff_id", staff["id"]).eq("event_type", "invited").execute().count
        if initial_events != 1 or staff["provisioning_status"] not in {"invited", "active"}:
            raise SystemExit("FAIL: partial bootstrap audit state is ambiguous.")
        test_email = user.email
        service.auth.admin.update_user_by_id(
            user.id, {"email_confirm": True, "password": test_password}
        )
    else:
        raise SystemExit("FAIL: isolated test DB is not empty or the recognized one-row retry state.")

    customer = (
        service.table("customers").select("id")
        .eq("auth_user_id", user.id).limit(1).execute().data
    )
    if customer:
        raise SystemExit("FAIL: staff Auth metadata created an unintended customer profile.")

    import backend.environment as environment
    environment.PROJECTS["local"][PROJECT_ID] = {"127.0.0.1", "localhost"}
    original_validate = environment.validate_supabase_target

    def validate_temp_project(url: str, profile: str | None = None) -> str:
        parsed = urlparse(url)
        if (
            profile == "local"
            and parsed.scheme == "http"
            and parsed.hostname == "127.0.0.1"
            and parsed.port == API_PORT
            and os.environ.get("SUPABASE_PROJECT_REF") == PROJECT_ID
        ):
            return PROJECT_ID
        return original_validate(url, profile)

    environment.validate_supabase_target = validate_temp_project
    os.environ.update({
        "PROGEAR_ENV": "local",
        "PROGEAR_ENV_FILE": "",
        "SUPABASE_URL": API_URL,
        "SUPABASE_PROJECT_REF": PROJECT_ID,
        "SUPABASE_SECRET_KEY": SERVICE_KEY,
        "SUPABASE_PUBLISHABLE_KEY": ANON_KEY,
        "PROGEAR_ENABLE_PAYMENT_SCHEDULER": "false",
        "FRONTEND_URL": "http://127.0.0.1:3004",
    })
    from backend.main import app

    anon_client = create_client(API_URL, ANON_KEY)
    login = anon_client.auth.sign_in_with_password({
        "email": test_email, "password": test_password,
    })
    session = login.session
    if not session or not session.access_token:
        raise SystemExit("FAIL: invited local identity could not sign in.")
    headers_aal1 = {"Authorization": f"Bearer {session.access_token}"}
    with TestClient(app) as web:
        if staff["provisioning_status"] == "invited":
            accepted = web.post("/staff/activate-invitation", headers=headers_aal1)
            if accepted.status_code != 200:
                raise SystemExit("FAIL: linked invite did not complete its supported activation route.")
        duplicate_accept = web.post("/staff/activate-invitation", headers=headers_aal1)
        if duplicate_accept.status_code != 403:
            raise SystemExit("FAIL: repeated invitation activation was not denied.")
        denied_aal1 = web.get("/staff/", headers=headers_aal1)
        if denied_aal1.status_code != 403:
            raise SystemExit("FAIL: Admin protected endpoint accepted AAL1.")

        client = create_client(API_URL, ANON_KEY)
        client.auth.set_session(session.access_token, session.refresh_token)
        factors = client.auth.mfa.list_factors()
        prior = [factor for factor in factors.totp if factor.friendly_name == "RS-02 disposable acceptance rerun"]
        if prior:
            factor_id = prior[0].id
        else:
            enrolled = client.auth.mfa.enroll({
                "factor_type": "totp", "friendly_name": "RS-02 disposable acceptance rerun",
            })
            factor_id = enrolled.id
            secret = enrolled.totp.secret
        challenge = client.auth.mfa.challenge({"factor_id": factor_id})
        if prior:
            # The one-time secret is intentionally not persisted; use the isolated test
            # factor only in a single run, or let the clean-stack test enroll it below.
            raise SystemExit("NOT VERIFIED: a prior TOTP factor exists but its secret is not retained for reuse.")
        verified = client.auth.mfa.verify({
            "factor_id": factor_id,
            "challenge_id": challenge.id,
            "code": totp(secret),
        })
        aal2_token = verified.access_token
        if not aal2_token:
            raise SystemExit("FAIL: local TOTP verification did not issue an AAL2 session.")
        headers_aal2 = {"Authorization": f"Bearer {aal2_token}"}
        allowed_aal2 = web.get("/staff/", headers=headers_aal2)
        if allowed_aal2.status_code != 200:
            raise SystemExit("FAIL: Admin protected endpoint rejected verified AAL2.")

    rest_headers_aal1 = {"apikey": ANON_KEY, **headers_aal1}
    rest_headers_aal2 = {"apikey": ANON_KEY, "Authorization": f"Bearer {aal2_token}"}
    with httpx.Client(timeout=10) as http:
        r1 = http.post(
            f"{API_URL}/rest/v1/rpc/has_staff_role",
            json={"allowed_roles": ["Admin"]}, headers=rest_headers_aal1,
        )
        r2 = http.post(
            f"{API_URL}/rest/v1/rpc/has_staff_role",
            json={"allowed_roles": ["Admin"]}, headers=rest_headers_aal2,
        )
    if r1.status_code != 200 or r1.json() is not False:
        raise SystemExit("FAIL: database role helper did not deny Admin privileges at AAL1.")
    if r2.status_code != 200 or r2.json() is not True:
        raise SystemExit("FAIL: database role helper did not allow the verified Admin at AAL2.")

    try:
        service.table("staff").insert({
            "full_name": metadata["full_name"], "email": test_email, "role": "Admin",
            "job_title": "Administrator", "location_id": None,
            "employment_start_date": time.strftime("%Y-%m-%d"),
            "is_active": True, "provisioning_status": "active", "access_status": "active",
            "auth_user_id": user.id,
        }).execute()
    except APIError:
        duplicate_count = len(service.table("staff").select("id").eq("auth_user_id", user.id).execute().data)
        if duplicate_count != 1:
            raise SystemExit("FAIL: a duplicate staff identity was not safely rejected.")
    else:
        raise SystemExit("FAIL: duplicate Admin staff record was accepted.")

    last_admin_guard = psql(
        "DO $$ DECLARE v_id uuid; v_message text; BEGIN "
        "SELECT id INTO v_id FROM auth.users "
        "WHERE raw_user_meta_data->>'full_name'='RS-02 Local Admin' "
        "AND raw_user_meta_data->>'account_type'='staff'; "
        "BEGIN UPDATE public.staff SET is_active=false WHERE auth_user_id=v_id; "
        "EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_message=MESSAGE_TEXT; "
        "IF v_message='The last active ProGear Admin cannot be removed or suspended.' "
        "THEN RAISE NOTICE 'RS02_LAST_ADMIN_GUARD_PASS'; RETURN; ELSE RAISE; END IF; "
        "END; RAISE EXCEPTION 'RS02_LAST_ADMIN_GUARD_MISSING'; END $$;"
    )
    if "RS02_LAST_ADMIN_GUARD_PASS" not in last_admin_guard:
        raise SystemExit("FAIL: last-Admin guard returned unexpected output.")

    event_count = service.table("staff_account_events").select(
        "id", count="exact"
    ).eq("target_staff_id", staff["id"]).execute().count
    if event_count != 2:
        raise SystemExit("FAIL: expected bootstrap and invitation-accepted audit entries.")

    print("PASS: first Admin linked to one organization-wide staff row with no customer profile.")
    print("PASS: invite activation is retry-denied; duplicate application activation did not create a second Admin.")
    print("PASS: backend and database role helper deny Admin privileges at AAL1; verified TOTP AAL2 succeeds.")
    print("PASS: bootstrap/acceptance audit entries recorded; last-active-Admin protection refused deactivation.")
    print("NOTE: test Auth/staff rows remain isolated in the named disposable local stack.")


if __name__ == "__main__":
    main()

