"""Genuine local GoTrue, MFA, invitation, recovery, and FastAPI acceptance."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import subprocess
import sys
import time
import uuid
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx

OPS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(OPS_ROOT))


API = "http://127.0.0.1:59551"
PROJECT = "progear-disposable-auth-acceptance-v8"
CONTAINER = f"supabase_db_{PROJECT}"
ANON = os.environ.get("PG_LOCAL_ANON_KEY", "")
SERVICE = os.environ.get("PG_LOCAL_SERVICE_KEY", "")
CURRENT_PHASE = "initialization"


class AcceptanceFailure(RuntimeError):
    pass


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AcceptanceFailure(message)


def request(method: str, path: str, *, key: str = ANON, token: str | None = None, body=None) -> httpx.Response:
    headers = {"apikey": key}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return httpx.request(method, API + path, headers=headers, json=body, timeout=20)


def result(response: httpx.Response, phase: str) -> dict:
    if response.status_code < 200 or response.status_code >= 300:
        raise AcceptanceFailure(f"{phase}: HTTP {response.status_code}; response body withheld")
    return response.json() if response.content else {}


def jwt_claim(token: str, name: str):
    segment = token.split(".")[1]
    segment += "=" * (-len(segment) % 4)
    return json.loads(base64.urlsafe_b64decode(segment))[name]


def totp(secret: str) -> str:
    clean = secret.replace(" ", "").upper()
    key = base64.b32decode(clean + "=" * ((8 - len(clean) % 8) % 8))
    counter = int(time.time() // 30).to_bytes(8, "big")
    digest = hmac.new(key, counter, hashlib.sha1).digest()
    offset = digest[-1] & 15
    code = (int.from_bytes(digest[offset : offset + 4], "big") & 0x7FFFFFFF) % 1_000_000
    return f"{code:06d}"


def psql(sql: str, variables: dict[str, str] | None = None) -> str:
    args = ["docker", "exec", "-i", CONTAINER, "psql", "-X", "-Atq", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"]
    for key, value in (variables or {}).items():
        args.extend(["-v", f"{key}={value}"])
    proc = subprocess.run(args, input=sql, text=True, capture_output=True, check=False)
    if proc.returncode:
        raise AcceptanceFailure("Disposable local database fixture operation failed; SQL output withheld")
    return proc.stdout.strip()


def add_staff(user_id: str, email: str, name: str, role: str, title: str, location_id: int | None) -> int:
    location = "NULL" if location_id is None else ":location_id::bigint"
    sql = f"""
      INSERT INTO public.staff(auth_user_id,email,full_name,role,job_title,location_id,
        is_active,provisioning_status,access_status,employment_start_date)
      VALUES (:'auth_id'::uuid,:'email',:'full_name',:'role',:'job_title',{location},
        true,'active','active',CURRENT_DATE)
      RETURNING id;
    """
    values = {"auth_id": user_id, "email": email, "full_name": name, "role": role, "job_title": title}
    if location_id is not None:
        values["location_id"] = str(location_id)
    return int(psql(sql, values))


def count_auth_profile(user_id: str) -> int:
    return int(psql("SELECT count(*) FROM public.customers WHERE auth_user_id=:'auth_id'::uuid;", {"auth_id": user_id}))


def create_auth_user(email: str, password: str, name: str, account_type: str) -> dict:
    return result(request("POST", "/auth/v1/admin/users", key=SERVICE, token=SERVICE, body={
        "email": email,
        "password": password,
        "email_confirm": True,
        "user_metadata": {"full_name": name, "account_type": account_type},
    }), "Auth account creation")


def sign_in(email: str, password: str) -> dict:
    return result(request("POST", "/auth/v1/token?grant_type=password", body={"email": email, "password": password}), "password sign-in")


def enroll_and_verify(token: str) -> tuple[str, str, str]:
    user_id = str(jwt_claim(token, "sub"))
    existing = psql(
        "SELECT id::text||'|'||secret FROM auth.mfa_factors "
        "WHERE user_id=:'user_id'::uuid AND factor_type='totp' AND status='verified' "
        "ORDER BY created_at LIMIT 1;",
        {"user_id": user_id},
    )
    if existing:
        factor_id, secret = existing.split("|", 1)
        factor = {"id": factor_id, "totp": {"secret": secret}}
    else:
        factor_name = f"Disposable-{uuid.uuid4().hex[:10]}"
        factor = result(request("POST", "/auth/v1/factors", token=token, body={"factor_type": "totp", "friendly_name": factor_name}), "TOTP enrollment")
    challenge = result(request("POST", f"/auth/v1/factors/{factor['id']}/challenge", token=token, body={}), "TOTP challenge")
    verified = result(request("POST", f"/auth/v1/factors/{factor['id']}/verify", token=token, body={
        "challenge_id": challenge["id"], "code": totp(factor["totp"]["secret"])
    }), "TOTP verification")
    token2 = verified.get("access_token", "")
    check(token2 and jwt_claim(token2, "aal") == "aal2", "TOTP verification did not produce AAL2")
    return token2, factor["id"], verified.get("refresh_token", "")


def api_staff(client, token: str) -> httpx.Response:
    return client.get("/staff/", headers={"Authorization": f"Bearer {token}"})


def main() -> None:
    global CURRENT_PHASE
    if os.environ.get("PROGEAR_ENV") != "local" or os.environ.get("SUPABASE_PROJECT_REF") != PROJECT:
        raise AcceptanceFailure("Refusing Auth acceptance unless the explicit local project selector matches.")
    if os.environ.get("SUPABASE_URL") != API or not ANON or not SERVICE:
        raise AcceptanceFailure("Refusing Auth acceptance without the pinned loopback URL and local keys.")

    CURRENT_PHASE = "empty disposable database preflight"
    counts = psql("SELECT (SELECT count(*) FROM auth.users)||':'||(SELECT count(*) FROM public.staff)||':'||(SELECT count(*) FROM public.customers);")
    resume_partial = os.environ.get("PG_LOCAL_RESUME_PARTIAL") == "1"
    if resume_partial:
        check(counts == "2:1:1", "Partial local Auth fixture state differs from the expected v4 recovery checkpoint.")
    else:
        check(counts == "0:0:0", "Disposable acceptance database is not empty; refusing to reuse test identities.")

    nonce = uuid.uuid4().hex
    admin_email = f"local-admin-{nonce}@example.com"
    customer_email = f"local-customer-{nonce}@example.com"
    password = "PgLocal-" + secrets.token_urlsafe(18) + "-12"
    new_password = "PgReset-" + secrets.token_urlsafe(18) + "-12"
    CURRENT_PHASE = "password policy check"
    weak = request("POST", "/auth/v1/admin/users", key=SERVICE, token=SERVICE, body={
        "email": f"weak-{nonce}@progear.test", "password": "weak123", "email_confirm": True
    })
    check(weak.status_code in (400, 422), "GoTrue accepted a password shorter than the configured 12-character minimum.")
    check(psql("SELECT count(*) FROM auth.users WHERE email=:'email';", {"email": f"weak-{nonce}@progear.test"}) == "0", "Weak password attempt created an Auth identity.")
    print("PASS: GoTrue enforces the global 12-character password minimum.")

    CURRENT_PHASE = "customer/staff registration and profile triggers"
    if resume_partial:
        admin_row = psql("SELECT auth_user_id::text||'|'||email||'|'||id::text FROM public.staff WHERE role='Admin' AND auth_user_id IS NOT NULL LIMIT 1;")
        customer_row = psql("SELECT auth_user_id::text||'|'||email FROM public.customers WHERE auth_user_id IS NOT NULL LIMIT 1;")
        admin_id, admin_email, admin_staff = admin_row.split('|', 2)
        customer_id, _old_customer_email = customer_row.split('|', 1)
        customer_email = f"local-customer-{nonce}@example.com"
        admin_staff_id = int(admin_staff)
        for user_id, new_email, name, account_type in (
            (admin_id, admin_email, "Disposable Admin", "staff"),
            (customer_id, customer_email, "Disposable Customer", "customer"),
        ):
            result(request("PUT", f"/auth/v1/admin/users/{user_id}", key=SERVICE, token=SERVICE, body={
                "email": new_email, "password": password, "email_confirm": True,
                "user_metadata": {"full_name": name, "account_type": account_type},
            }), "disposable fixture password reset")
        check(count_auth_profile(admin_id) == 0 and count_auth_profile(customer_id) == 1, "Resumed customer/staff profile state is inconsistent.")
    else:
        admin = create_auth_user(admin_email, password, "Disposable Admin", "staff")
        customer = create_auth_user(customer_email, password, "Disposable Customer", "customer")
        admin_id, customer_id = str(admin["id"]), str(customer["id"])
        check(count_auth_profile(admin_id) == 0, "Staff Auth signup still created a customer profile.")
        check(count_auth_profile(customer_id) == 1, "Customer Auth signup did not create its intended customer profile.")
        store_id = int(psql("SELECT id FROM public.inventory_locations WHERE name='Main Store' AND location_type='Store' AND is_active LIMIT 1;"))
        admin_staff_id = add_staff(admin_id, admin_email, "Disposable Admin", "Admin", "Administrator", None)
    store_id = int(psql("SELECT id FROM public.inventory_locations WHERE name='Main Store' AND location_type='Store' AND is_active LIMIT 1;"))
    print("PASS: intended customer registration creates a profile; Admin/staff Auth registration does not.")

    CURRENT_PHASE = "Admin AAL1 sign-in and RLS checks"
    admin_aal1 = sign_in(admin_email, password)
    check(jwt_claim(admin_aal1["access_token"], "aal") == "aal1", "Password sign-in did not produce AAL1.")
    anon_headers = {"apikey": ANON, "Authorization": f"Bearer {admin_aal1['access_token']}"}
    rows = httpx.get(API + "/rest/v1/staff?select=id", headers=anon_headers, timeout=20)
    check(rows.status_code == 200 and len(rows.json()) == 1, "Admin AAL1 row visibility is not limited to the Admin's own staff record.")

    CURRENT_PHASE = "FastAPI client initialization"
    from fastapi.testclient import TestClient
    from backend.main import app

    with TestClient(app) as client:
        CURRENT_PHASE = "Admin MFA and privileged access"
        admin_aal1_response = api_staff(client, admin_aal1["access_token"])
        check(admin_aal1_response.status_code == 403, "FastAPI allowed genuine Admin AAL1 to access the staff module.")
        admin_aal2, _admin_factor, _admin_refresh = enroll_and_verify(admin_aal1["access_token"])
        aal2_rows = httpx.get(API + "/rest/v1/staff?select=id", headers={"apikey": ANON, "Authorization": f"Bearer {admin_aal2}"}, timeout=20)
        check(aal2_rows.status_code == 200 and len(aal2_rows.json()) == 1, "Admin AAL2 did not receive the expected organization-wide RLS access.")
        admin_fastapi = api_staff(client, admin_aal2)
        check(admin_fastapi.status_code == 200, "FastAPI did not authorize genuine Admin AAL2.")
        last_admin = client.put(f"/staff/{admin_staff_id}", headers={"Authorization": f"Bearer {admin_aal2}"}, json={
            "role": "Manager", "job_title": "Store Manager", "location_id": store_id,
        })
        check(last_admin.status_code == 400, "Last-Admin protection did not reject demotion of the only active Admin.")
        print("PASS: genuine Admin password session was AAL1-denied, then TOTP AAL2-authorized by Postgres RLS and FastAPI.")
        print("PASS: last-active-Admin demotion was rejected by the backend safeguard.")

        refreshed = result(request("POST", "/auth/v1/token?grant_type=refresh_token", body={"refresh_token": admin_aal1["refresh_token"]}), "session refresh")
        check(bool(refreshed.get("access_token")), "GoTrue session refresh did not return a new access token.")
        print("PASS: GoTrue session refresh completed.")

        CURRENT_PHASE = "customer password recovery"
        recovery_request = client.post("/auth/password-recovery", json={"email": customer_email})
        check(recovery_request.status_code == 200, f"Customer password recovery request failed through FastAPI (HTTP {recovery_request.status_code}).")
        generated = result(request("POST", "/auth/v1/admin/generate_link", key=SERVICE, token=SERVICE, body={"type": "recovery", "email": customer_email}), "recovery-link generation")
        token_hash = generated.get("hashed_token") or generated.get("properties", {}).get("hashed_token")
        check(bool(token_hash), "GoTrue did not return a recovery token hash.")
        recovered = result(request("POST", "/auth/v1/verify", body={"type": "recovery", "token_hash": token_hash}), "recovery verification")
        password_update = request("PUT", "/auth/v1/user", token=recovered["access_token"], body={"password": new_password})
        check(password_update.status_code == 200, "GoTrue refused the verified customer password reset.")
        denied = request("POST", "/auth/v1/token?grant_type=password", body={"email": customer_email, "password": password})
        accepted = request("POST", "/auth/v1/token?grant_type=password", body={"email": customer_email, "password": new_password})
        check(denied.status_code in (400, 401) and accepted.status_code == 200, "Customer recovery did not replace the password as expected.")
        print("PASS: customer recovery request, token verification, password change, and new-password sign-in completed.")

        CURRENT_PHASE = "staff invitation and onboarding"
        invite_email = f"local-invite-{nonce}@example.com"
        invited_response = client.post("/staff/", headers={"Authorization": f"Bearer {admin_aal2}"}, json={
            "full_name": "Disposable Invited Staff", "email": invite_email, "role": "Sales Staff",
            "job_title": "Sales Staff", "location_id": store_id,
        })
        check(invited_response.status_code == 200, f"Backend staff invitation failed with HTTP {invited_response.status_code}.")
        invited = invited_response.json()
        invited_id = int(invited["id"])
        invited_auth_id = str(invited["auth_user_id"])
        check(invited["provisioning_status"] == "invited", "New staff invitation did not remain pending before acceptance.")
        check(count_auth_profile(invited_auth_id) == 0, "Staff invitation created a customer profile.")

        invite_link = result(request("POST", "/auth/v1/admin/generate_link", key=SERVICE, token=SERVICE, body={
            "type": "invite", "email": invite_email,
        }), "invitation-link generation")
        invite_hash = invite_link.get("hashed_token") or invite_link.get("properties", {}).get("hashed_token")
        check(bool(invite_hash), "GoTrue did not return an invitation token hash.")
        invite_session = result(request("POST", "/auth/v1/verify", body={"type": "invite", "token_hash": invite_hash}), "invitation completion")
        request("PUT", "/auth/v1/user", token=invite_session["access_token"], body={"password": password})
        activated = client.post("/staff/activate-invitation", headers={"Authorization": f"Bearer {invite_session['access_token']}"})
        check(activated.status_code == 200 and activated.json()["provisioning_status"] == "active", "Accepted invite was not activated by the backend.")
        print("PASS: real staff invitation, GoTrue invite verification, password setup, and backend activation completed without customer-profile creation.")

        CURRENT_PHASE = "role promotion and Manager MFA"
        employee_session = sign_in(invite_email, password)
        before_promotion = client.get("/auth/me", headers={"Authorization": f"Bearer {employee_session['access_token']}"})
        check(before_promotion.status_code == 200 and before_promotion.json()["role"] == "Sales Staff", "Invited user did not sign in as Sales Staff after activation.")
        promotion = client.put(f"/staff/{invited_id}", headers={"Authorization": f"Bearer {admin_aal2}"}, json={"role": "Manager", "job_title": "Store Manager"})
        check(promotion.status_code == 200 and promotion.json()["role"] == "Manager", "Admin role promotion workflow failed.")
        check(api_staff(client, employee_session["access_token"]).status_code == 401, "Role change did not revoke the pre-promotion staff access token.")
        old_role_refresh = request("POST", "/auth/v1/token?grant_type=refresh_token", body={"refresh_token": employee_session["refresh_token"]})
        check(old_role_refresh.status_code in (400, 401), "Role change did not revoke the pre-promotion refresh token.")
        employee_session = sign_in(invite_email, password)
        manager_aal1 = client.get("/staff/", headers={"Authorization": f"Bearer {employee_session['access_token']}"})
        check(manager_aal1.status_code == 403, "Promoted Manager AAL1 session was not denied privileged access.")
        manager_aal2, manager_factor, manager_refresh = enroll_and_verify(employee_session["access_token"])
        manager_allowed = api_staff(client, manager_aal2)
        check(manager_allowed.status_code == 200, "TOTP-verified Manager AAL2 session was not authorized.")
        print("PASS: role promotion took effect on the existing session; Manager AAL1 denied and TOTP AAL2 authorized.")

        CURRENT_PHASE = "suspension, restoration, and revoked sessions"
        suspended = client.patch(f"/staff/{invited_id}/access", headers={"Authorization": f"Bearer {admin_aal2}"}, json={"access_status": "suspended"})
        check(suspended.status_code == 200 and suspended.json()["access_status"] == "suspended", "Staff account suspension failed.")
        check(api_staff(client, manager_aal2).status_code in (401, 403), "Suspended staff token remained authorized.")
        refresh_after_suspend = request("POST", "/auth/v1/token?grant_type=refresh_token", body={"refresh_token": manager_refresh})
        check(refresh_after_suspend.status_code in (400, 401), "Suspended staff refresh token remained valid in GoTrue.")
        restored = client.patch(f"/staff/{invited_id}/access", headers={"Authorization": f"Bearer {admin_aal2}"}, json={"access_status": "active"})
        check(restored.status_code == 200 and restored.json()["access_status"] == "active", "Staff account restoration failed.")
        check(api_staff(client, manager_aal2).status_code == 401, "Pre-revocation session was accepted after access restoration.")
        manager_new_aal1 = sign_in(invite_email, password)
        manager_new_aal2, _, _ = enroll_and_verify(manager_new_aal1["access_token"])
        check(api_staff(client, manager_new_aal2).status_code == 200, "Restored Manager could not regain access with a new verified session.")
        print("PASS: suspension revoked GoTrue refresh sessions; restoration rejected the old access token and a fresh Manager AAL2 session succeeded.")

        CURRENT_PHASE = "route separation, audit, and history retention"
        customer_auth = accepted.json()["access_token"]
        customer_staff = client.get("/staff/", headers={"Authorization": f"Bearer {customer_auth}"})
        check(customer_staff.status_code == 403, "Customer identity gained staff access.")
        staff_orders = client.get("/orders/", headers={"Authorization": f"Bearer {manager_new_aal2}"})
        check(staff_orders.status_code == 403, "Staff identity with no customer profile accessed customer orders.")
        events = psql("SELECT count(*) FROM public.staff_account_events WHERE target_staff_id=:'staff_id'::bigint AND event_type IN ('invited','invitation_accepted','staff_updated','access_suspended','access_restored');", {"staff_id": str(invited_id)})
        check(int(events) >= 5, "Expected staff account lifecycle events were not retained in the audit table.")
        print("PASS: customer/staff route separation and staff lifecycle audit events verified.")

        # Auth deletion must detach identities while retaining both staff and
        # customer history. No staff/customer row is directly deleted.
        for user_id in (invited_auth_id, admin_id):
            deleted = request("DELETE", f"/auth/v1/admin/users/{user_id}", key=SERVICE, token=SERVICE)
            check(deleted.status_code in (200, 204), "Local Auth identity cleanup failed.")
        retained_staff = psql("SELECT count(*) FROM public.staff WHERE id IN (:'admin_staff'::bigint,:'invited_staff'::bigint) AND auth_user_id IS NULL;", {"admin_staff": str(admin_staff_id), "invited_staff": str(invited_id)})
        check(retained_staff == "2", "Auth deletion did not retain staff history and detach Auth links.")
        customer_deleted = request("DELETE", f"/auth/v1/admin/users/{customer_id}", key=SERVICE, token=SERVICE)
        check(customer_deleted.status_code in (200, 204), "Local customer Auth identity cleanup failed.")
        retained_customer = psql("SELECT count(*) FROM public.customers WHERE auth_user_id IS NULL AND email=:'email';", {"email": customer_email})
        check(retained_customer == "1", "Auth deletion did not retain the customer history row.")
        print("PASS: Auth identity cleanup preserved staff/customer history without bypassing retention safeguards.")

    if os.environ.get("PROGEAR_ENABLE_PAYMENT_SCHEDULER", "").lower() == "true":
        raise AcceptanceFailure("Payment expiration scheduler must remain disabled for local acceptance.")
    print("PASS: disposable Auth acceptance finished; the payment scheduler remained disabled.")


if __name__ == "__main__":
    try:
        main()
    except AcceptanceFailure as error:
        print(f"FAIL: {error}", file=sys.stderr)
        raise SystemExit(1)
    except Exception:
        import traceback
        frames = traceback.extract_tb(sys.exc_info()[2])
        stack = ",".join(f"{Path(frame.filename).name}:{frame.name}:{frame.lineno}" for frame in frames[-4:])
        print(f"FAIL: unexpected error during {CURRENT_PHASE} ({type(sys.exc_info()[1]).__name__}); trace={stack}; secrets and response bodies withheld.", file=sys.stderr)
        raise SystemExit(1)

