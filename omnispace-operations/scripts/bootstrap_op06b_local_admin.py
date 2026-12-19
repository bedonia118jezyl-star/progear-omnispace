"""Bootstrap the one OP-06B local Admin on the guarded local reconstruction stack.

Uses local Auth invite + current-time invitation acceptance, records audit events,
verifies AAL2 and last-Admin protection, and never prints credentials or tokens.
"""
from __future__ import annotations
import base64, hashlib, hmac, json, os, secrets, subprocess, sys, time
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
PROJECT = "progear-local-reconstruction"
CONTAINER = f"supabase_auth_{PROJECT}"
DB_CONTAINER = f"supabase_db_{PROJECT}"
API = "http://127.0.0.1:54321"
EMAIL = "administrator@progear.example"
NAME = "Avery Santos"

def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")

def make_key(role: str, secret: str, issuer: str) -> str:
    now = int(time.time())
    header = b64(json.dumps({"alg":"HS256","typ":"JWT"},separators=(",",":")).encode())
    payload = b64(json.dumps({"iss":issuer,"role":role,"aud":"authenticated","iat":now,"exp":now+3600},separators=(",",":")).encode())
    body = f"{header}.{payload}"
    signature = b64(hmac.new(secret.encode(),body.encode(),hashlib.sha256).digest())
    return f"{body}.{signature}"

def totp(secret: str) -> str:
    key=base64.b32decode(secret.upper()+"="*((8-len(secret)%8)%8))
    counter=int(time.time()//30).to_bytes(8,"big")
    digest=hmac.new(key,counter,hashlib.sha1).digest(); offset=digest[-1]&15
    return f"{(int.from_bytes(digest[offset:offset+4],'big')&0x7fffffff)%1000000:06d}"

def main() -> None:
    from supabase import create_client
    from postgrest.exceptions import APIError
    labels=json.loads(subprocess.check_output(["docker","inspect","--format","{{json .Config.Labels}}",DB_CONTAINER],text=True))
    if labels.get("com.supabase.cli.project") != PROJECT or Path(labels.get("com.supabase.cli.workdir","")).resolve() != ROOT:
        raise SystemExit("FAIL: local project identity/workdir mismatch.")
    if "54322" not in subprocess.check_output(["docker","port",DB_CONTAINER,"5432/tcp"],text=True):
        raise SystemExit("FAIL: local database port mismatch.")
    auth_env=subprocess.check_output(["docker","inspect","--format","{{json .Config.Env}}",CONTAINER],text=True)
    values=dict(item.split("=",1) for item in json.loads(auth_env) if "=" in item)
    secret=values.get("GOTRUE_JWT_SECRET",""); issuer=values.get("GOTRUE_JWT_ISSUER","supabase")
    if not secret or values.get("GOTRUE_EXTERNAL_EMAIL_ENABLED","true").lower() != "false" or values.get("GOTRUE_SMTP_HOST") != f"supabase_inbucket_{PROJECT}":
        raise SystemExit("FAIL: local Auth key or local-only email sink was not verified.")
    dbq="SELECT (SELECT count(*) FROM public.staff WHERE role='Admin' AND lower(email)=lower('administrator@progear.example') AND auth_user_id IS NULL AND is_active AND access_status='active' AND provisioning_status='invited')::text||'|'||(SELECT count(*) FROM public.staff)::text||'|'||(SELECT count(*) FROM public.staff WHERE is_active)::text||'|'||(SELECT count(*) FROM public.staff WHERE NOT is_active)::text||'|'||(SELECT count(*) FROM auth.users)::text||'|'||(SELECT count(*) FROM public.customers WHERE email LIKE '%@progear.example' AND auth_user_id IS NOT NULL)::text;"
    state=subprocess.check_output(["docker","exec",DB_CONTAINER,"psql","-X","-qAt","-U","supabase_admin","-d","postgres","-c",dbq],text=True).strip()
    if state != "1|16|11|5|0|0":
        raise SystemExit("FAIL: local roster/Auth/customer precondition mismatch: "+state)
    service_key=make_key("service_role",secret,issuer); anon_key=make_key("anon",secret,issuer)
    os.environ.update({"PROGEAR_ENV":"local","PROGEAR_ENV_FILE":"","SUPABASE_URL":API,"SUPABASE_PROJECT_REF":PROJECT,"SUPABASE_SECRET_KEY":service_key,"SUPABASE_PUBLISHABLE_KEY":anon_key,"PROGEAR_ENABLE_PAYMENT_SCHEDULER":"false","FRONTEND_URL":"http://127.0.0.1:3005"})
    service=create_client(API,service_key)
    temp_password="Local-"+secrets.token_urlsafe(32)+"-A9!"
    invited=service.auth.admin.invite_user_by_email(EMAIL,{"data":{"full_name":NAME,"account_type":"staff"},"redirect_to":"http://127.0.0.1:3005/staff/accept-invitation"})
    user=getattr(invited,"user",None)
    if not user or not user.id: raise SystemExit("FAIL: local Auth invite did not create the existing roster Admin identity.")
    service.auth.admin.update_user_by_id(user.id,{"email_confirm":True,"password":temp_password})
    staff_rows=service.table("staff").select("id,auth_user_id,provisioning_status,access_status").eq("email",EMAIL).eq("role","Admin").execute().data
    if len(staff_rows)!=1 or staff_rows[0]["auth_user_id"] is not None or staff_rows[0]["provisioning_status"]!="invited":
        raise SystemExit("FAIL: the canonical unlinked Admin roster row changed unexpectedly.")
    staff=staff_rows[0]
    service.table("staff").update({"auth_user_id":user.id}).eq("id",staff["id"]).is_("auth_user_id","null").execute()
    service.table("staff_account_events").insert({"actor_staff_id":None,"target_staff_id":staff["id"],"event_type":"invited","details":{"source":"op06b_local_initial_admin_bootstrap"}}).execute()
    if service.table("customers").select("id").eq("auth_user_id",user.id).execute().data:
        raise SystemExit("FAIL: staff signup trigger created an unintended customer profile.")
    login=create_client(API,anon_key).auth.sign_in_with_password({"email":EMAIL,"password":temp_password})
    if not login.session or not login.session.access_token: raise SystemExit("FAIL: local invitation identity could not sign in.")
    headers={"Authorization":f"Bearer {login.session.access_token}"}
    import backend.main as backend_main
    from fastapi.testclient import TestClient
    with TestClient(backend_main.app) as web:
        cors=web.options("/health",headers={"Origin":"http://127.0.0.1:3005","Access-Control-Request-Method":"GET"})
        if cors.status_code not in (200,204) or cors.headers.get("access-control-allow-origin")!="http://127.0.0.1:3005":
            raise SystemExit("FAIL: local successor API CORS did not allow its preview origin.")
        activate=web.post("/staff/activate-invitation",headers=headers)
        if activate.status_code!=200 or activate.json().get("provisioning_status")!="active":
            raise SystemExit("FAIL: current-time staff invitation acceptance failed.")
        if web.post("/staff/activate-invitation",headers=headers).status_code!=403:
            raise SystemExit("FAIL: repeated invitation acceptance was not denied.")
        if web.get("/staff/​",headers=headers).status_code not in (403,404):
            raise SystemExit("FAIL: unverified AAL1 Admin unexpectedly accessed staff administration.")
    client=create_client(API,anon_key); client.auth.set_session(login.session.access_token,login.session.refresh_token)
    factors=client.auth.mfa.list_factors()
    prior=[f for f in getattr(factors,"all",[]) if getattr(f,"factor_type",None)=="totp" and getattr(f,"friendly_name",None)=="OP-06B local acceptance"]
    if prior: raise SystemExit("FAIL: unexpected prior test MFA factor; refusing to continue without its secret.")
    enrolled=client.auth.mfa.enroll({"factor_type":"totp","friendly_name":"OP-06B local acceptance"})
    challenge=client.auth.mfa.challenge({"factor_id":enrolled.id})
    verified=client.auth.mfa.verify({"factor_id":enrolled.id,"challenge_id":challenge.id,"code":totp(enrolled.totp.secret)})
    if not verified.access_token: raise SystemExit("FAIL: local TOTP did not issue an AAL2 token.")
    headers2={"Authorization":f"Bearer {verified.access_token}"}
    with TestClient(backend_main.app) as web:
        allowed=web.get("/staff/",headers=headers2)
        if allowed.status_code!=200: raise SystemExit("FAIL: AAL2 Admin was denied staff administration.")
    try:
        service.table("staff").update({"is_active":False}).eq("id",staff["id"]).execute()
    except APIError as exc:
        if "last active" not in str(exc).lower():
            raise SystemExit("FAIL: last-Admin update was blocked for an unexpected reason.") from exc
    else:
        raise SystemExit("FAIL: database allowed deactivation of the last active Admin.")
    final=subprocess.check_output(["docker","exec",DB_CONTAINER,"psql","-X","-qAt","-F","|","-U","supabase_admin","-d","postgres","-c","SELECT count(*) FILTER(WHERE role='Admin' AND is_active AND access_status='active' AND provisioning_status='active' AND auth_user_id IS NOT NULL), (SELECT count(*) FROM auth.users), (SELECT count(*) FROM public.customers WHERE email LIKE '%@progear.example' AND auth_user_id IS NOT NULL), (SELECT count(*) FROM public.staff_account_events WHERE target_staff_id=(SELECT id FROM public.staff WHERE role='Admin') AND event_type IN ('invited','invitation_accepted'));"],text=True).strip()
    if final != "1|1|0|2": raise SystemExit("FAIL: final local Admin/audit/customer isolation check failed: "+final)
    print("PASS: one roster-linked local Admin; invitation acceptance; MFA/AAL2 enforcement; organization-wide staff view; duplicate acceptance denied; last-Admin deactivation rejected; CORS local preview allowed; synthetic customer links remain empty.")

if __name__=="__main__": main()
