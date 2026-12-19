"""Local-only behavioral checks for the OmniSpace rev2 gateway.

Uses two disposable GoTrue identities and only the loopback Supabase API. Both
users and the temporary allowlist entry are removed in a finally block.
"""
from __future__ import annotations

import os
import secrets
import subprocess
import sys
import uuid

import httpx

PROJECT = "progear-disposable-rev2-auth-v11"
API = "http://127.0.0.1:59851"
CONTAINER = f"supabase_db_{PROJECT}"
ANON = os.environ.get("PG_LOCAL_ANON_KEY", "")
SERVICE = os.environ.get("PG_LOCAL_SERVICE_KEY", "")


def require(condition: bool, label: str) -> None:
    if not condition:
        raise RuntimeError(f"FAIL: {label}")


def psql(sql: str, variables: dict[str, str] | None = None) -> str:
    args = ["docker", "exec", "-i", CONTAINER, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"]
    for name, value in (variables or {}).items():
        args.extend(["-v", f"{name}={value}"])
    result = subprocess.run(args, input=sql, text=True, capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError("Disposable local SQL operation failed; output withheld.")
    return result.stdout.strip()


def request(method: str, path: str, *, key: str = ANON, token: str | None = None, body=None, profile=False):
    headers = {"apikey": key}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if profile:
        headers["Content-Profile"] = "omnispace_sync"
        headers["Accept-Profile"] = "omnispace_sync"
    return httpx.request(method, API + path, headers=headers, json=body, timeout=20)


def create_user(email: str, password: str) -> str:
    response = request("POST", "/auth/v1/admin/users", key=SERVICE, token=SERVICE, body={
        "email": email, "password": password, "email_confirm": True,
        "user_metadata": {"account_type": "staff", "full_name": "Disposable Sync Check"},
    })
    require(response.status_code == 200, "local disposable Auth user creation")
    return str(response.json()["id"])


def main() -> None:
    require(os.environ.get("PROGEAR_ENV") == "local", "explicit local environment selector")
    require(os.environ.get("SUPABASE_PROJECT_REF") == PROJECT, "disposable local project reference")
    require(os.environ.get("SUPABASE_URL") == API and ANON and SERVICE, "loopback API and local credentials")
    email_a = f"rev2-allow-{uuid.uuid4().hex}@example.com"
    email_b = f"rev2-deny-{uuid.uuid4().hex}@example.com"
    password = "Rev2-" + secrets.token_urlsafe(18) + "-Local"
    users: list[str] = []
    page_fixture_product: str | None = None
    try:
        allow_id = create_user(email_a, password)
        users.append(allow_id)
        deny_id = create_user(email_b, password)
        users.append(deny_id)
        require(psql("SELECT count(*) FROM public.customers WHERE auth_user_id IN (:'a'::uuid,:'b'::uuid);", {"a": allow_id, "b": deny_id}) == "0", "system identities create no customer profile")
        require(psql("SELECT count(*) FROM public.staff WHERE auth_user_id IN (:'a'::uuid,:'b'::uuid);", {"a": allow_id, "b": deny_id}) == "0", "disposable sync identities create no staff records")
        psql("INSERT INTO omnispace_sync.allowed_user(user_id,note) VALUES (:'uid'::uuid,'disposable local acceptance');", {"uid": allow_id})

        # Isolated catalog rows exercise page size and keyset continuation.
        fixture = uuid.uuid4().hex
        page_fixture_product = psql(
            "INSERT INTO public.products(department_id,name,slug) "
            "SELECT min(id),:'name',:'slug' FROM public.departments RETURNING id;",
            {"name": f"Disposable Sync Page {fixture}", "slug": f"local-sync-page-{fixture}"},
        )
        require(bool(page_fixture_product), "local product page fixture creation")
        variant_ids = psql(
            "INSERT INTO public.product_variants(product_id,sku,size,price,stock_quantity) VALUES "
            "(:'pid'::bigint,:'sku1','A',1,0),(:'pid'::bigint,:'sku2','B',1,0),(:'pid'::bigint,:'sku3','C',1,0) RETURNING id;",
            {"pid": page_fixture_product, "sku1": f"SYNC-{fixture}-1", "sku2": f"SYNC-{fixture}-2", "sku3": f"SYNC-{fixture}-3"},
        ).splitlines()
        require(len(variant_ids) == 3, "three local product-variant page fixtures")

        session = request("POST", "/auth/v1/token?grant_type=password", body={"email": email_a, "password": password})
        require(session.status_code == 200, "allowlisted disposable sign-in")
        token_a = session.json()["access_token"]
        denied_session = request("POST", "/auth/v1/token?grant_type=password", body={"email": email_b, "password": password})
        require(denied_session.status_code == 200, "unauthorized disposable sign-in")
        token_b = denied_session.json()["access_token"]

        meta = request("POST", "/rest/v1/rpc/meta", token=token_a, body={}, profile=True)
        require(meta.status_code == 200, "allowlisted meta RPC")
        m = meta.json()
        require(m.get("organization_code") == "PSG" and m.get("contract_version") == "1.3"
                and m.get("adapter_version") == "1.3-rev2", "ProGear v1.3-rev2 metadata")
        require(m.get("currency_code") == "PHP" and m.get("tax_basis") == "exclusive", "currency and tax basis contract")
        print("PASS: allowlisted disposable user received the expected ProGear rev2 metadata.")

        page_payload = {"entity": "products", "updated_since": "2000-01-01T00:00:00.000Z", "after_key": None,
                        "updated_until": "2099-01-01T00:00:00.000Z", "limit": 2}
        page = request("POST", "/rest/v1/rpc/get_page", token=token_a, body=page_payload, profile=True)
        require(page.status_code == 200, "allowlisted read-only products page")
        parsed = page.json()
        require(set(("count", "next", "data")).issubset(parsed), "paged response envelope")
        require(parsed["count"] == 2 and len(parsed["data"]) == 2 and parsed["next"], "page limit and continuation cursor")
        next_cursor = parsed["next"]
        next_payload = {**page_payload, "updated_since": next_cursor["updated_at"], "after_key": next_cursor["key"]}
        second_page = request("POST", "/rest/v1/rpc/get_page", token=token_a, body=next_payload, profile=True)
        require(second_page.status_code == 200, "allowlisted second keyset page")
        second = second_page.json()
        require(second["count"] == 1 and len(second["data"]) == 1 and second["next"] is None,
                "keyset continuation without duplicate or skipped page rows")
        all_keys = [row["source_product_id"] for row in parsed["data"] + second["data"]]
        require(set(all_keys) == set(variant_ids), "catalog page keys match the three isolated variants")
        print("PASS: bounded get_page pagination returned three fixture variants across two checkpointed pages.")

        deny = request("POST", "/rest/v1/rpc/meta", token=token_b, body={}, profile=True)
        require(deny.status_code in (401, 403), "unauthorized identity denied at the gateway")
        print("PASS: authenticated but non-allowlisted user was denied by the sync gateway.")

        resp = request("GET", "/rest/v1/sales?select=*", token=token_a)
        require(resp.status_code >= 400 or (resp.status_code == 200 and resp.json() == []),
                "direct sales API returned no rows to the unlinked sync identity")
        resp = request("GET", "/rest/v1/allowed_user?select=*", token=token_a, profile=True)
        require(resp.status_code >= 400, "direct read denied for omnispace_sync.allowed_user")
        print("PASS: direct sales access returned no rows for the unlinked sync identity; allowlist table access was denied.")

        unknown = request("POST", "/rest/v1/rpc/get_page", token=token_a,
                          body={**page_payload, "entity": "not_a_contract_entity"}, profile=True)
        require(unknown.status_code == 400, "unknown entity rejected")
        print("PASS: unrecognized entity was rejected by the adapter.")
        print("LIMIT: cursor pagination is verified with isolated catalog fixtures. No operational fixture rows are present, so sales/eligible-return totals, cost gaps, withheld-row behavior, and business reconciliation still need an authorized operational fixture workflow.")
    finally:
        if page_fixture_product:
            psql("DELETE FROM public.products WHERE id=:'pid'::bigint;", {"pid": page_fixture_product})
        if users:
            for uid in users:
                psql("DELETE FROM omnispace_sync.allowed_user WHERE user_id=:'uid'::uuid;", {"uid": uid})
            for uid in users:
                deleted = request("DELETE", f"/auth/v1/admin/users/{uid}", key=SERVICE, token=SERVICE)
                require(deleted.status_code in (200, 204), "disposable Auth identity cleanup")
        print("PASS: temporary allowlist, Auth identities, and catalog page fixtures cleaned up; no operational records changed.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        raise SystemExit(1)

