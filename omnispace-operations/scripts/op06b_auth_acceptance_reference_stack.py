"""Genuine Auth/MFA reference-stack probe, with temporary local accounts only."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import subprocess
import sys
import time
import uuid

import httpx

API = "http://127.0.0.1:55421"
PROJECT = "progear-clean-reconstruction"
DB = f"supabase_db_{PROJECT}"
AUTH = f"supabase_auth_{PROJECT}"


def require(ok: bool, label: str) -> None:
    if not ok:
        raise RuntimeError(f"FAIL: {label}")


def local_guards() -> None:
    info = json.loads(subprocess.check_output(["docker", "inspect", AUTH], text=True))[0]
    labels = info.get("Config", {}).get("Labels", {})
    require(labels.get("com.supabase.cli.project") == PROJECT, "expected local reference project")
    env = dict(item.split("=", 1) for item in info.get("Config", {}).get("Env", []) if "=" in item)
    require(env.get("GOTRUE_EXTERNAL_EMAIL_ENABLED") == "true", "reference local email provider enabled")
    require(env.get("GOTRUE_MAILER_AUTOCONFIRM") == "true", "local auth auto-confirm enabled")
    require(env.get("GOTRUE_SMTP_HOST") == f"supabase_inbucket_{PROJECT}", "email routed only to local Inbucket")
    require(env.get("GOTRUE_SMTP_PORT") == "1025", "local Inbucket SMTP port")
    port = subprocess.check_output(["docker", "port", DB, "5432/tcp"], text=True)
    require(":55422" in port, "reference local database mapped to loopback port 55422")


def request(client: httpx.Client, method: str, path: str, *, token: str | None = None, body=None) -> httpx.Response:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return client.request(method, API + path, headers=headers, json=body)


def payload(token: str) -> dict:
    segment = token.split(".")[1]
    segment += "=" * (-len(segment) % 4)
    return json.loads(base64.urlsafe_b64decode(segment))


def totp(secret: str) -> str:
    alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
    bits = "".join(f"{alphabet.index(c):05b}" for c in secret.upper().replace(" ", ""))
    key = bytes(int(bits[i : i + 8], 2) for i in range(0, len(bits) - 7, 8))
    counter = int(time.time() // 30).to_bytes(8, "big")
    digest = hmac.new(key, counter, hashlib.sha1).digest()
    offset = digest[-1] & 15
    code = (int.from_bytes(digest[offset : offset + 4], "big") & 0x7FFFFFFF) % 1_000_000
    return f"{code:06d}"


def psql(sql: str, values: dict[str, str] | None = None) -> str:
    cmd = ["docker", "exec", "-i", DB, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "supabase_admin", "-d", "postgres"]
    for key, value in (values or {}).items():
        cmd.extend(["-v", f"{key}={value}"])
    result = subprocess.run(cmd, input=sql, text=True, capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError("local Auth fixture DB operation failed; details withheld")
    return result.stdout.strip()


def main() -> None:
    local_guards()
    nonce = uuid.uuid4().hex
    manager_email = f"op06b-manager-{nonce}@example.invalid"
    customer_email = f"op06b-customer-{nonce}@example.invalid"
    password = "Local-Acceptance-" + secrets.token_urlsafe(18)
    manager_id = customer_id = None
    manager_staff_id = None
    with httpx.Client(timeout=12) as client:
        try:
            for email, kind in ((manager_email, "staff"), (customer_email, "customer")):
                resp = request(client, "POST", "/auth/v1/signup", body={
                    "email": email,
                    "password": password,
                    "data": {"full_name": "OP06B Disposable " + kind.title(), "account_type": kind},
                })
                require(resp.status_code in (200, 201), f"local {kind} signup HTTP {resp.status_code}")
                user = resp.json().get("user") or resp.json()
                uid = str(user.get("id", ""))
                require(uid, f"local {kind} signup returned a user")
                if kind == "staff":
                    manager_id = uid
                else:
                    customer_id = uid
            require(psql("SELECT count(*) FROM public.customers WHERE auth_user_id=:'uid'::uuid;", {"uid": manager_id}) == "0",
                    "staff signup did not create a customer profile")
            require(psql("SELECT count(*) FROM public.customers WHERE auth_user_id=:'uid'::uuid;", {"uid": customer_id}) == "1",
                    "customer signup created exactly one owned profile")

            store_id = psql("SELECT id FROM public.inventory_locations WHERE is_active AND location_type='Store' ORDER BY id LIMIT 1;")
            require(store_id.isdigit(), "active local Store available for temporary Manager")
            manager_staff_id = psql(
                "INSERT INTO public.staff(auth_user_id,email,full_name,role,job_title,location_id,is_active,provisioning_status,access_status,employment_start_date) "
                "VALUES (:'uid'::uuid,:'email','OP06B Disposable Manager','Manager','Store Manager',:'location'::bigint,true,'active','active',CURRENT_DATE) RETURNING id;",
                {"uid": manager_id, "email": manager_email, "location": store_id},
            )
            require(manager_staff_id.isdigit(), "temporary local Manager linked to its Auth identity")

            signed = request(client, "POST", "/auth/v1/token?grant_type=password", body={"email": manager_email, "password": password})
            require(signed.status_code == 200, f"Manager password sign-in HTTP {signed.status_code}")
            aal1 = signed.json()["access_token"]
            require(payload(aal1).get("aal") == "aal1", "Manager first-factor session is AAL1")
            enrolled_resp = request(client, "POST", "/auth/v1/factors", token=aal1,
                                    body={"factor_type": "totp", "friendly_name": "OP06B disposable Manager MFA"})
            require(enrolled_resp.status_code in (200, 201), f"Manager TOTP enrollment HTTP {enrolled_resp.status_code}")
            factor = enrolled_resp.json()
            factor_id = factor.get("id")
            secret = ((factor.get("totp") or {}).get("secret"))
            require(factor_id and secret, "Manager TOTP enrollment returned factor material")
            challenge_resp = request(client, "POST", f"/auth/v1/factors/{factor_id}/challenge", token=aal1, body={})
            require(challenge_resp.status_code in (200, 201), f"Manager TOTP challenge HTTP {challenge_resp.status_code}")
            challenge_id = challenge_resp.json().get("id")
            verify_resp = request(client, "POST", f"/auth/v1/factors/{factor_id}/verify", token=aal1,
                                  body={"challenge_id": challenge_id, "code": totp(secret)})
            require(verify_resp.status_code == 200, f"Manager TOTP verification HTTP {verify_resp.status_code}")
            aal2 = verify_resp.json().get("access_token", "")
            require(payload(aal2).get("aal") == "aal2", "verified Manager factor produced AAL2")

            customer_login = request(client, "POST", "/auth/v1/token?grant_type=password", body={"email": customer_email, "password": password})
            require(customer_login.status_code == 200, f"customer sign-in HTTP {customer_login.status_code}")
            customer_token = customer_login.json()["access_token"]
            require(payload(customer_token).get("aal") == "aal1", "customer sign-in does not require staff MFA")
            cust_resp = request(client, "GET", "/rest/v1/customers?select=id,auth_user_id&limit=100", token=customer_token)
            require(cust_resp.status_code == 200, f"customer profile route HTTP {cust_resp.status_code}")
            profiles = cust_resp.json()
            require(len(profiles) == 1 and profiles[0].get("auth_user_id") == customer_id,
                    "customer can read only its own profile")
            orders_resp = request(client, "GET", "/rest/v1/sales?select=id,customer_id&limit=100", token=customer_token)
            require(orders_resp.status_code in (200, 401, 403), "customer order endpoint returned a supported RLS result")
            require(orders_resp.status_code != 200 or orders_resp.json() == [], "customer cannot read another customer's orders")
            print("PASS: isolated reference Auth accepted temporary Manager and customer signups; Manager TOTP issued AAL2; customer sign-in/profile ownership passed.")
        finally:
            if manager_staff_id:
                # Staff rows are intentionally retained for audit/history. Revoke access,
                # mark the one-off fixture cancelled, and let Auth-user deletion unlink it.
                psql("UPDATE public.staff SET is_active=false, provisioning_status='cancelled', access_status='suspended', employment_end_date=CURRENT_DATE, access_revoked_before=now() WHERE id=:'sid'::bigint;", {"sid": manager_staff_id})
            if customer_email:
                psql("DELETE FROM public.customers WHERE email=:'email';", {"email": customer_email})
            if manager_email or customer_email:
                psql("DELETE FROM auth.users WHERE lower(email) IN (lower(:'manager'),lower(:'customer'));", {
                    "manager": manager_email, "customer": customer_email,
                })
            leftovers = psql("SELECT (SELECT count(*) FROM auth.users WHERE lower(email) IN (lower(:'manager'),lower(:'customer'))) || '|' || (SELECT count(*) FROM public.staff WHERE lower(email)=lower(:'manager') AND (is_active OR provisioning_status <> 'cancelled' OR access_status <> 'suspended' OR auth_user_id IS NOT NULL)) || '|' || (SELECT count(*) FROM public.customers WHERE lower(email)=lower(:'customer'));", {
                "manager": manager_email, "customer": customer_email,
            })
            require(leftovers == "0|0|0", "temporary local Auth/staff/customer fixtures removed")
            print("PASS: temporary Auth identities and customer profile removed; Manager staff audit row retained inactive, cancelled, suspended and unlinked; existing Admin unchanged.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        raise SystemExit(1)
