#!/usr/bin/env python3
"""Local tests for ProGear Sports PH's OmniSpace script package v1.3-rev2 (010, 020, 030, rollbacks, checks), contract v1.3.

LOCAL PostgreSQL only; never a real project. Every row it inserts is fictional.
Usage:
  python3 -I run_020_tests.py --schema progear_production_schema.sql --stubs supabase_stubs.sql \
      --s010 010_progear_change_tracking.sql --r010 010_progear_change_tracking_rollback.sql \
      --s020 020_omnispace_api_adapter.sql --r020 020_omnispace_api_adapter_rollback.sql \
      --s030 030_omnispace_sync_access.sql --old010 old/010.sql --old020 old/020.sql \
      --contract-dir contract/ --host <socket_dir> --port <port>
--schema is ProGear's own pg_dump as committed (PostgreSQL 17); the few PostgreSQL 17-only lines are removed here so
it restores on PostgreSQL 16. Expected values are computed in Python, independently of the SQL, using the contract's
reference functions (allocate, page_errors, sequence_errors, the JSON schema) from test_contract_v1_3.py.
"""
import argparse, json, re, subprocess, sys, tempfile
from decimal import Decimal, ROUND_HALF_UP
from datetime import datetime, timedelta, timezone
from pathlib import Path

ap = argparse.ArgumentParser()
for a in ("schema", "stubs", "s010", "r010", "s020", "r020", "s030", "r030", "preflight", "acceptance", "old010", "old020",
          "contract-dir", "host", "port"):
    ap.add_argument("--" + a, required=True)
ap.add_argument("--quiet-mutants", action="store_true")
ap.add_argument("--skip-mutants", action="store_true")
A = ap.parse_args()
sys.path.insert(0, str(Path(A.contract_dir).resolve()))
import test_contract_v1_3 as TC  # noqa: E402

PASS, FAIL = [], []
def check(name, ok, detail=""):
    ok = bool(ok)
    (PASS if ok else FAIL).append(name)
    if not A.quiet_mutants:
        print(("PASS  " if ok else "FAIL  ") + name + ("" if ok or not detail else f"   [{str(detail)[:300]}]"))
    return ok

def psql(db, sql, ok_fail=False):
    p = subprocess.run(["psql", "-h", A.host, "-p", A.port, "-U", "postgres", "-d", db, "-X", "-At", "-q",
                        "-v", "ON_ERROR_STOP=1"], input=sql, text=True, capture_output=True,
                       env={"PGOPTIONS": "-c client_min_messages=warning", "PATH": "/usr/bin:/bin"})
    if p.returncode and not ok_fail:
        raise RuntimeError(f"psql failed on {db}: {p.stderr.strip()[:600]}\nSQL: {sql[:300]}")
    return p.returncode, p.stdout.strip(), p.stderr.strip()
def q(db, sql): return psql(db, sql)[1]
def j(db, sql): return json.loads(q(db, sql))
def runfile(db, path, ok_fail=False): return psql(db, Path(path).read_text(), ok_fail)

# ------------------------------------------------------------------ database from ProGear's own dump
TPL = "psg_tpl"
def pg16(dump):
    out = []
    for ln in dump.splitlines():
        if ln.startswith(("\\restrict", "\\unrestrict", "SET transaction_timeout")) or ln == "CREATE SCHEMA public;":
            continue
        if "MAINTAIN" in ln:   # PostgreSQL 17 privilege
            ln = ln.replace(",MAINTAIN", "").replace("MAINTAIN,", "")
            if re.match(r"^(GRANT|REVOKE) MAINTAIN ", ln): continue
        out.append(ln)
    return "\n".join(out) + "\n"

def build_template():
    psql("postgres", f"drop database if exists {TPL};")
    psql("postgres", f"create database {TPL};")
    runfile(TPL, A.stubs)
    psql(TPL, "do $$ begin if not exists (select from pg_roles where rolname='supabase_admin') then create role supabase_admin nologin; end if; end $$;")
    psql(TPL, pg16(Path(A.schema).read_text()))

def fresh(db):
    psql("postgres", f"drop database if exists {db};")
    psql("postgres", f"create database {db} template {TPL};")

# ------------------------------------------------------------------ fictional catalog, sales and returns
def money(c): return f"{c // 100}.{c % 100:02d}"
def pesos(c): return f"{Decimal(c) / 100:.2f}"
def r12(c): return int((Decimal(c) * Decimal("0.12")).quantize(Decimal(1), ROUND_HALF_UP))
def alloc_nocap(total, weights):
    """Independent largest-remainder split without the gross cap (shipping and tax)."""
    if total == 0: return [0] * len(weights)
    base = sum(weights)
    fl = [total * w // base for w in weights]; rem = [total * w % base for w in weights]
    for i in sorted(range(len(weights)), key=lambda i: (-rem[i], i))[: total - sum(fl)]: fl[i] += 1
    return fl

LOC = {5001: ("Central (test)", "TST-WH", "Warehouse"), 5002: ("Store (test)", "TST-STORE", "Store")}
DEPT = {1001: "Footwear (test)", 1002: "Apparel (test)"}
BRAND = {2001: "Fictional Run", 2002: "Fictional Court"}
PROD = {3001: ("Fictional Runner", 1001, 2001), 3002: ("Fictional Tee", 1002, 2002),
        3003: ("Fictional Bag", 1002, 2001), 3004: ("Fictional Socks", 1001, None)}
VAR = {  # id: (product, sku, size, color, material, price_c, active)
    4001: (3001, "TST-RUN-42", "42", "Black", None, 300000, True),
    4002: (3001, "TST-RUN-43", "43", "Black", "Mesh", 300000, True),
    4003: (3002, "TST-TEE-M", "M", "Red", None, 80000, True),
    4005: (3002, "TST-TEE-L", "L", "Red", None, 80000, False),
    4004: (3003, "TST-BAG", None, None, None, 150000, True),
    4006: (3004, "TST-SOCK-UNSOLD", "Free size", None, None, 15000, True),
    4007: (3004, "TST-FREE-A", "Gift", None, None, 0, True),
    4008: (3004, "TST-FREE-B", "Gift", "Blue", None, 0, True),
}
LAYERS = {  # id: (variant, location, received, remaining, unit_cost_c, received_at)
    8001: (4001, 5001, 10, 4, 180000, "2026-11-01"), 8002: (4001, 5002, 5, 5, 200000, "2026-11-20"),
    8003: (4003, 5001, 20, 0, 30000, "2026-11-01"), 8004: (4003, 5001, 10, 0, 32001, "2026-11-15"),
    8005: (4002, 5002, 3, 3, 210050, "2026-11-10"),
}
CODES = {7001: ("TESTORDER", "Order-wide"), 7002: ("TESTBRAND", "Specific Items"),
         7003: ("TESTDEPT", "Specific Items"), 7004: ("TESTPROD", "Specific Items")}
SCOPE = [("brands", 7002, "brand_id", 2001), ("departments", 7003, "department_id", 1001),
         ("products", 7004, "product_id", 3003)]
CUST = 1501
LONG_NO = "PSG-T-" + "X" * 60
# key, id, order number, Manila time, status, channel, customer?, payment, discount_c, delivery_c, tax_c (None = 12%),
# code, lines [(variant, qty)], flags
SALES = [
    ("s1", 6001, "PSG-T-0001", "2026-12-10 10:00:00", "Completed", "Online", True, "GCash", 15000, 15000, None, 7001,
     [(4001, 1), (4003, 2)], {}),
    ("s2", 6002, "POS-20261210-0001", "2026-12-10 11:00:00", "Completed", "Walk-in", False, "Cash", 0, 0, None, None,
     [(4004, 1), (4001, 2)], {}),
    ("s3", 6003, "PSG-T-0003", "2026-12-11 09:00:00", "Processing", "Online", True, "GCash", 50000, 15000, None, 7002,
     [(4001, 1), (4003, 1), (4004, 1)], {}),
    ("s4", 6004, "PSG-T-0004", "2026-12-12 09:00:00", "Completed", "Online", True, "Card", 200000, 0, None, 7004,
     [(4001, 1), (4004, 1)], {}),
    ("s5", 6005, "PSG-T-0005", "2026-12-11 10:00:00", "Confirmed", None, True, "COD", 0, 0, None, None,
     [(4002, 1)], {}),
    ("s6", 6006, "PSG-T-0006", "2026-12-10 23:59:59.999", "Completed", "Online", True, "GCash", 1, 15009, None, 7001,
     [(4003, 1), (4005, 1)], {}),
    ("s7", 6007, "PSG-T-0007", "2026-12-11 12:00:00", "Completed", "Online", True, "GCash", 0, 10001, None, None,
     [(4007, 1), (4008, 2)], {}),
    ("s8", 6008, "PSG-T-0008", "2026-12-11 13:00:00", "Cancelled", "Online", True, "GCash", 0, 15000, None, None,
     [(4003, 1)], {}),
    ("s9", 6009, "PSG-T-0009", "2026-12-11 14:00:00", "Pending", "Online", True, "GCash", 0, 15000, None, None,
     [(4004, 1)], {}),
    ("s10", 6010, "PSG-T-0010", "2026-12-11 15:00:00", "Ready for Pickup", "Online", True, "GCash", 0, 0, None, None,
     [(4003, 1)], {}),
    ("s11", 6011, "POS-20261211-0001", "2026-12-11 16:00:00", "Completed", "Walk-in", False, "Cash", 0, 0, None, None,
     [(4001, 1)], {}),
    ("s12", 6012, "POS-20261212-0001", "2026-12-12 10:00:00", "Completed", "Walk-in", False, "Cash", 0, 0, 100, None,
     [(4007, 1)], {}),
    ("s13", 6013, LONG_NO, "2026-12-12 11:00:00", "Completed", "Walk-in", False, "Cash", 0, 0, None, None,
     [(4003, 1)], {}),
    ("s14", 6014, "PSG-T-0014", "2026-12-11 00:00:00", "Completed", "Online", True, "GCash", 0, 15000, None, None,
     [(4002, 1)], {}),
    ("s15", 6015, "PSG-T-0015", "2026-12-12 12:00:00", "Completed", "Online", True, "GCash", 30000, 15000, None, 7003,
     [(4002, 1), (4003, 3)], {}),
    ("s16", 6016, "PSG-T-0016", "2026-12-12 13:00:00", "Completed", "Online", True, "GCash", 0, 15000, None, None,
     [(4005, 1)], {}),
]
import random
rnd = random.Random(20261213)
for n in range(40):   # POS sales loaded after 010 in one transaction: identical change stamps, for paging ties
    vs = rnd.sample([4001, 4002, 4003, 4004], rnd.randint(1, 3))
    SALES.append((f"b{n}", 6100 + n, f"POS-202612{rnd.randint(1, 9):02d}-{n + 1:04d}",
                  f"2026-12-{rnd.randint(1, 9):02d} {rnd.randint(8, 21):02d}:{rnd.randint(0, 59):02d}:00",
                  "Completed", "Walk-in", False, "Cash", 0, 0, None, None, [(v, rnd.randint(1, 4)) for v in vs],
                  {"bulk": True}))
SALE_COST = {  # (sale key, variant): [(layer, qty, unit_cost_c)]
    ("s1", 4001): [(8001, 1, 180000)], ("s1", 4003): [(8003, 1, 30000), (8004, 1, 32001)],
    ("s2", 4001): [(8001, 1, 180000)],                          # 1 of 2 units costed: partial -> not_tracked
    ("s6", 4003): [(8003, 1, 30000)],
    ("s15", 4003): [(8003, 1, 30000), (8004, 2, 32001)],        # (300.00 + 2 x 320.01) / 3 = 313.34
}
RET = [  # id, number, sale key, status, refund_c, items [(variant, qty, restock)], free-text reason, category, approved +h
    # r1 refunds exactly the line's discounted value: (3000.00 - 97.82) = 2902.18, the ceiling process_return_refund allows
    (9001, "RT-T-0001", "s1", "Completed", 290218, [(4001, 1, True)], "Too small", "Wrong Item", 2),
    (9002, "RT-T-0002", "s2", "Approved", 100000, [(4004, 1, False), (4001, 1, True)],
     "Fictional Person, call 09170000000", "Defective", None),                 # approved_at not set: falls back
    (9003, "RT-T-0003", "s1", "Pending", 0, [(4003, 1, False)], "Not needed", "Changed Mind", None),
    (9004, "RT-T-0004", "s16", "Rejected", 0, [(4005, 1, False)], "Late", "Other", None),
    (9005, "RT-T-0005", "s6", "Approved", 500000, [(4003, 1, True)], "Broken zip", "Defective", 1),  # above ceiling: withheld
    (9006, "RT-T-0006", "s11", "Completed", 300000, [(4001, 1, True)], "Broken sole", "Damaged", 3),
    # r7: a discounted line (2700.00 after 300.00 off) and an undiscounted one (800.00): 1000.00 -> 771.43 + 228.57
    (9007, "RT-T-0007", "s15", "Completed", 100000, [(4002, 1, True), (4003, 1, False)], "Wrong size", "Not as Described", 1),
]
STOCK = {(4001, 5001): (4, 1), (4001, 5002): (5, 0), (4003, 5001): (7, 2), (4004, 5002): (2, 0), (4002, 5002): (3, 0)}
S = {s[0]: s for s in SALES}
def item_id(sale_key, variant):
    s = S[sale_key]; return s[1] * 10 + [v for v, _ in s[12]].index(variant) + 1

def sale_calc(s):
    key, sid, no, ts, status, ch, cust, pay, disc, ship, tax, code, lines, fl = s
    gross = [VAR[v][5] * qn for v, qn in lines]
    if tax is None: tax = r12(sum(gross) - disc + ship)
    return gross, disc, ship, tax

def catalog_sql():
    x = "".join(f"insert into public.inventory_locations (id, name, code, location_type) values ({i}, '{n}', '{c}', '{t}');\n"
                for i, (n, c, t) in LOC.items())
    x += "".join(f"insert into public.departments (id, name, slug) values ({i}, '{n}', 'tst-{i}');\n" for i, n in DEPT.items())
    x += "".join(f"insert into public.brands (id, name) values ({i}, '{n}');\n" for i, n in BRAND.items())
    x += "".join(f"insert into public.products (id, department_id, brand_id, name, slug) values ({i}, {d}, {b if b else 'null'}, '{n}', 'tst-p{i}');\n"
                 for i, (n, d, b) in PROD.items())
    sq = lambda v: "null" if v is None else f"'{v}'"
    x += "".join(f"insert into public.product_variants (id, product_id, sku, size, color, material, price, is_active) values "
                 f"({i}, {p}, '{k}', {sq(sz)}, {sq(c)}, {sq(m)}, {pesos(pr)}, {str(a).lower()});\n"
                 for i, (p, k, sz, c, m, pr, a) in VAR.items())
    x += "".join(f"update public.inventory_stock set quantity_on_hand = {oh}, quantity_reserved = {rs} where variant_id = {v} and location_id = {l};\n"
                 for (v, l), (oh, rs) in STOCK.items())
    x += "".join(f"insert into public.inventory_cost_layers (id, variant_id, location_id, quantity_received, quantity_remaining, unit_cost, received_at, source_cost_layer_id, created_at) values "
                 f"({i}, {v}, {l}, {r}, {rem}, {pesos(c)}, '{d} 09:00+08', {i}, '{d} 09:00+08');\n"
                 for i, (v, l, r, rem, c, d) in LAYERS.items())
    x += (f"insert into public.customers (id, full_name, email, phone, address) values ({CUST}, 'Fictional Person', "
          f"'fictional.person@example.test', '09170000000', '1 Fictional St, Makati');\n")
    for i, (c, sc) in CODES.items():
        x += (f"insert into public.discount_codes (id, code, name, discount_type, discount_value, scope, starts_at) values "
              f"({i}, '{c}', '{c} (test)', 'Fixed Amount', 100, '{sc}', '2026-11-01');\n")
    for tbl, code, col, val in SCOPE:
        x += f"insert into public.discount_code_{tbl} (discount_code_id, {col}) values ({code}, {val});\n"
    return x

def sale_sql(s):
    key, sid, no, ts, status, ch, cust, pay, disc, ship, tax, code, lines, fl = s
    gross, disc, ship, tax = sale_calc(s)
    sub = sum(gross)
    x = (f"insert into public.sales (id, customer_id, order_number, order_date, status, payment_method, payment_status, subtotal,"
         f" discount, total_amount, notes, created_at, sales_channel, fulfillment_method, shipping_address, delivery_fee, tax_rate,"
         f" tax_amount) values ({sid}, {CUST if cust else 'null'}, '{no}', '{ts}+08', '{status}', '{pay}', 'Paid', {pesos(sub)},"
         f" {pesos(disc)}, {pesos(sub - disc + ship + tax)}, 'Call Fictional Person 09170000000', '{ts}+08',"
         f" {('null' if ch is None else repr(ch))}, {('null' if ch != 'Online' else repr('Delivery'))},"
         f" {('null' if ch != 'Online' else repr('1 Fictional St, Makati'))}, {pesos(ship)}, 0.12, {pesos(tax)});\n")
    for n, (v, qn) in enumerate(lines):
        x += (f"insert into public.sale_items (id, sale_id, variant_id, quantity, unit_price, subtotal) values "
              f"({sid * 10 + n + 1}, {sid}, {v}, {qn}, {pesos(VAR[v][5])}, {pesos(VAR[v][5] * qn)});\n")
    if code:
        st = "Reserved" if status in ("Pending", "Confirmed", "Processing") else "Redeemed"
        x += (f"insert into public.discount_redemptions (discount_code_id, sale_id, customer_id, status, reserved_at, redeemed_at) values "
              f"({code}, {sid}, {CUST}, '{st}', '{ts}+08', {('null' if st == 'Reserved' else repr(ts + '+08'))});\n")
    for (k, v), layers in SALE_COST.items():
        if k == key:
            for lay, qn, c in layers:
                x += (f"insert into public.sale_item_cost_layers (sale_item_id, cost_layer_id, quantity, unit_cost, created_at) values "
                      f"({item_id(k, v)}, {lay}, {qn}, {pesos(c)}, '{ts}+08');\n")
    return x

RT = {r[0]: r for r in RET}
def ret_ts(rid):
    return (datetime.strptime(S[RT[rid][2]][3][:19], "%Y-%m-%d %H:%M:%S") + timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
def ret_approved(rid):
    return (datetime.strptime(ret_ts(rid), "%Y-%m-%d %H:%M:%S") + timedelta(hours=RT[rid][8])).strftime("%Y-%m-%d %H:%M:%S")

def returns_sql():
    x = ""
    for rid, no, sk, st, ref, items, reason, cat, apr in RET:
        ts = ret_ts(rid)
        at = "null" if apr is None else f"'{ret_approved(rid)}+08'"
        x += (f"insert into public.returns (id, sale_id, return_number, return_date, reason, return_reason, approved_at, status,"
              f" refund_amount, created_at) values ({rid}, {S[sk][1]}, '{no}', '{ts}+08', '{reason}', '{cat}', {at}, '{st}',"
              f" {pesos(ref)}, '{ts}+08');\n")
        for n, (v, qn, rs) in enumerate(items):
            x += (f"insert into public.return_items (id, return_id, sale_item_id, quantity, restock) values "
                  f"({rid * 10 + n + 1}, {rid}, {item_id(sk, v)}, {qn}, {str(rs).lower()});\n")
    return x

# ------------------------------------------------------------------ expectations (independent of the SQL)
STATUS = {"Pending": "Pending", "Confirmed": "Processing", "Processing": "Processing", "Ready for Pickup": "Processing",
          "Completed": "Completed", "Cancelled": "Cancelled"}
def eligible(code, v):
    if code is None or CODES[code][1] == "Order-wide": return True
    p = VAR[v][0]; d, b = PROD[p][1], PROD[p][2]
    return any(c == code and ((t == "brands" and val == b) or (t == "departments" and val == d) or (t == "products" and val == p))
               for t, c, _, val in SCOPE)

def stored_discounts(s):
    """sale_items.discount_amount as ProGear's allocate_discount_to_sale_items trigger writes it when the redemption is
    recorded: the code's eligible lines in id order, each TRUNC(discount x subtotal / eligible total, 2), the last eligible
    line takes the remainder; the discount is capped at the eligible total. No code: every line 0.00."""
    _, _, _, _, _, _, _, _, disc, _, _, code, lines, _ = s
    gross = [VAR[v][5] * qn for v, qn in lines]
    d = [0] * len(lines)
    if not code or disc <= 0: return d
    el = [i for i, (v, _) in enumerate(lines) if eligible(code, v)]
    tot = sum(gross[i] for i in el)
    if tot <= 0: return d
    cap = min(disc, tot); done = 0
    for i in el:
        d[i] = cap - done if i == el[-1] else cap * gross[i] // tot
        done += d[i]
    return d

def expected_lines():
    out, withheld = {}, {}
    for s in SALES:
        key, sid, no, ts, status, ch, cust, pay, _, _, _, code, lines, fl = s
        gross, disc, ship, tax = sale_calc(s)
        d = stored_discounts(s)
        if sum(d) != disc or any(x < 0 or x > g for x, g in zip(d, gross)):
            withheld[key] = "DISCOUNT_LINES_MISMATCH"; continue
        sh = alloc_nocap(ship, gross if sum(gross) > 0 else [qn for _, qn in lines])
        w = [g - a + b for g, a, b in zip(gross, d, sh)]
        if tax and sum(w) == 0: withheld[key] = "TAX_ALLOCATION_REFUSED"; continue
        if len(no) > 64: withheld[key] = "BAD_ORDER_NUMBER"; continue
        tx = alloc_nocap(tax, w)
        for n, (v, qn) in enumerate(lines):
            lay = SALE_COST.get((key, v), [])
            cq = sum(x[1] for x in lay)
            uc = (Decimal(sum(x[1] * x[2] for x in lay)) / 100 / qn).quantize(Decimal("0.01"), ROUND_HALF_UP) if cq == qn else None
            out[str(sid * 10 + n + 1)] = dict(sale=key, no=no, line_no=n + 1, variant=v, qty=qn, unit=VAR[v][5], disc=d[n],
                                              ship=sh[n], tax=tx[n], status=status, ch=ch, cust=cust, pay=pay, ts=ts,
                                              uc=None if uc is None else f"{uc:.2f}", order_disc=disc, order_ship=ship,
                                              order_tax=tax)
    return out, withheld

def manila_iso(local):
    fmt = "%Y-%m-%d %H:%M:%S.%f" if "." in local else "%Y-%m-%d %H:%M:%S"
    t = datetime.strptime(local, fmt).replace(tzinfo=timezone(timedelta(hours=8))).astimezone(timezone.utc)
    return t.strftime("%Y-%m-%dT%H:%M:%S.") + f"{t.microsecond // 1000:03d}Z"

def valid(defn, rec): return [e.message for e in TC.validator(defn).iter_errors(rec)]

def pull(db, entity, since="2000-01-01T00:00:00.000Z", until=None, limit=500, via="omnispace_api"):
    envs, after = [], None
    if until is None: until = q(db, "select omnispace_api.iso(now())")
    while True:
        args = f"'{entity}', '{since}', {('null' if after is None else repr(after))}, '{until}', {limit}"
        env = j(db, f"select {via}.get_page({args});")
        envs.append(env)
        if env["next"] is None or len(envs) > 2000: return envs
        since, after = env["next"]["updated_at"], env["next"]["key"]

def records(envs): return [r for e in envs for r in e["data"]]
def envelope_errors(envs, defn):
    return ([m for e in envs for m in valid("envelope", e)] + [m for e in envs for r in e["data"] for m in valid(defn, r)]
            + [x for e in envs for x in TC.page_errors(e)] + TC.sequence_errors(envs))
PII = re.compile(r"fictional\.person|Fictional Person|0917|Fictional St|Makati|Too small|Wrong size|Broken|Not needed", re.I)

# ================================================================== the suite
def suite(db):
    exp, wh = expected_lines()
    meta = j(db, "select omnispace_api.meta();")
    check("meta is valid against the contract schema", not valid("meta", meta), valid("meta", meta))
    check("meta declares PSG, contract 1.3, adapter 1.3-rev2, tax exclusive, returns and channel supported, no expenses/targets/history",
          meta["organization_code"] == "PSG" and meta["contract_version"] == "1.3" and meta["tax_basis"] == "exclusive"
          and meta.get("adapter_version") == "1.3-rev2"
          and meta["supports"] == dict(returns=True, expenses=False, targets=False, inventory_history=False, channel=True))

    # ---------- order lines
    envs = pull(db, "order_lines", limit=3); allrec = records(envs)
    e = envelope_errors(envs, "order_line")
    check("order_lines: every page and record valid; contract page and sequence checks pass", not e, e[:3])
    check("order_lines: contract row rules pass (no DISCOUNT_EXCEEDS_GROSS)", not [x for r in allrec for x in TC.row_errors(r, "PSG")])
    lines = [r for r in allrec if not r["is_deleted"]]
    got = {r["source_order_line_id"]: r for r in lines}
    check(f"order_lines: exactly the expected {len(exp)} lines are sent", set(got) == set(exp),
          f"missing {sorted(set(exp) - set(got))[:5]}, extra {sorted(set(got) - set(exp))[:5]}")
    ok = lambda f: all(f(got[k], x) for k, x in exp.items() if k in got)
    check("order_lines: order number, variant, quantity and unit price match the sale rows",
          ok(lambda r, x: r["source_order_id"] == x["no"] and r["source_product_id"] == str(x["variant"])
             and r["quantity"] == x["qty"] and r["unit_price"] == money(x["unit"])))
    check("order_lines: line_no follows sale_items.id within each sale", ok(lambda r, x: r["line_no"] == x["line_no"]))
    check("order_lines: each line's discount is what ProGear's checkout trigger stored (independent re-implementation)",
          ok(lambda r, x: r["discount_amount"] == money(x["disc"])))
    dbd = dict(x.split("|") for x in q(db, "select id || '|' || discount_amount from public.sale_items").splitlines())
    check("order_lines: each line's discount equals sale_items.discount_amount in the database, unchanged",
          all(dbd[k] == r["discount_amount"] for k, r in got.items()))
    s3 = {r["source_product_id"]: r["discount_amount"] for r in lines if r["source_order_id"] == "PSG-T-0003"}
    check("order_lines: a brand-scoped code (s3) is shared only by that brand's lines; the other line gets 0.00",
          s3 == {"4001": "333.33", "4003": "0.00", "4004": "166.67"}, s3)
    s15 = {r["source_product_id"]: r["discount_amount"] for r in lines if r["source_order_id"] == "PSG-T-0015"}
    check("order_lines: a department-scoped code (s15) goes wholly to the Footwear line", s15 == {"4002": "300.00", "4003": "0.00"}, s15)
    check("order_lines: shipping (delivery fee) split by largest remainder weighted by line gross",
          ok(lambda r, x: r["shipping_fee"] == money(x["ship"])))
    check("order_lines: tax split by largest remainder weighted by line net plus its shipping share",
          ok(lambda r, x: r["tax_amount"] == money(x["tax"])))
    by = {}
    for k, x in exp.items(): by.setdefault(x["sale"], []).append(got.get(k))
    sums = lambda f, sale: sum(int(Decimal(r[f]) * 100) for r in by[sale] if r)
    first = lambda sale: next(x for x in exp.values() if x["sale"] == sale)
    check("order_lines: per sale, line discounts, shipping and tax add up exactly to sales.discount, delivery_fee, tax_amount",
          all(sums("discount_amount", s) == first(s)["order_disc"] and sums("shipping_fee", s) == first(s)["order_ship"]
              and sums("tax_amount", s) == first(s)["order_tax"] for s in by))
    s1 = sorted((r for r in lines if r["source_order_id"] == "PSG-T-0001"), key=lambda r: r["line_no"])
    check("order_lines: the online order s1 (delivery 150.00, discount 150.00 stored as 97.82 + 52.18, tax 552.00) is sent with its real tax and shipping",
          [(r["discount_amount"], r["shipping_fee"], r["tax_amount"]) for r in s1] == [("97.82", "97.83", "360.00"), ("52.18", "52.17", "192.00")],
          [(r["discount_amount"], r["shipping_fee"], r["tax_amount"]) for r in s1])
    t = sorted((r for r in lines if r["source_order_id"] == "PSG-T-0006"), key=lambda r: r["line_no"])
    check6 = [(money(exp[k]["disc"]), money(exp[k]["ship"]), money(exp[k]["tax"])) for k in sorted(exp) if exp[k]["sale"] == "s6"]
    check("order_lines: a tie (two equal lines, s6): the stored 0.01 discount sits on line 2, the odd centavo of shipping on line 1",
          [(r["discount_amount"], r["shipping_fee"], r["tax_amount"]) for r in t] == check6 and t[1]["discount_amount"] == "0.01"
          and t[0]["shipping_fee"] == "75.05",
          [(r["discount_amount"], r["shipping_fee"], r["tax_amount"]) for r in t])
    z = sorted((r for r in lines if r["source_order_id"] == "PSG-T-0007"), key=lambda r: r["line_no"])
    check("order_lines: a zero-value order (s7) splits its delivery fee by quantity and still adds up",
          [r["shipping_fee"] for r in z] == ["33.34", "66.67"], [r["shipping_fee"] for r in z])
    check("order_lines: status map Pending/Confirmed/Processing/Ready for Pickup/Completed/Cancelled (P4)",
          ok(lambda r, x: r["order_status"] == STATUS[x["status"]] and r["source_status"] == x["status"]))
    check("order_lines: channel_type is sales_channel; a NULL channel (s5) is sent as null",
          ok(lambda r, x: r["channel_type"] == x["ch"]) and got[str(6005 * 10 + 1)]["channel_type"] is None)
    check("order_lines: payment_method from sales.payment_method", ok(lambda r, x: r["payment_method"] == x["pay"]))
    check("order_lines: order_ts is order_date in UTC with milliseconds (s6 placed 23:59:59.999 Manila)",
          ok(lambda r, x: r["order_ts"] == manila_iso(x["ts"])))
    check("order_lines: customer_ref is PSG-CUST-<id> for a customer and null for a walk-in guest (P6)",
          ok(lambda r, x: r["customer_ref"] == (f"PSG-CUST-{CUST}" if x["cust"] else None)))
    check("order_lines: unit cost is the FIFO cost per unit at_sale when the layers cover the whole line, else null and not_tracked",
          ok(lambda r, x: r["unit_cost"] == x["uc"] and r["cost_basis"] == ("at_sale" if x["uc"] else "not_tracked")))
    check("order_lines: s1's two-layer line costs (300.00 + 320.01) / 2 = 310.01; s15's three units 313.34; s2's half-costed line is null",
          got[str(60011 + 1)]["unit_cost"] == "310.01" and got[str(60151 + 1)]["unit_cost"] == "313.34"
          and got[str(60021 + 1)]["unit_cost"] is None and got[str(60021 + 1)]["cost_basis"] == "not_tracked")
    check("order_lines: a cost of 0.00 is never sent for an unknown cost (7.4)", not any(r["unit_cost"] == "0.00" for r in lines))
    check("order_lines: discount tracked, PHP, product_identity known", all(r["discount_basis"] == "tracked" and r["currency_code"] == "PHP"
          and r["product_identity"] == "known" for r in lines))
    check("order_lines: no name, e-mail, phone, address or note text appears in the data", not PII.search(json.dumps(lines)))
    st = {}
    for r in allrec: st.setdefault(r["source_order_id"], set()).add(r["source_updated_at"])
    check("order_lines: every line of a sale carries the same change time (the sale's latest change)", all(len(v) == 1 for v in st.values()))
    check("order_lines: many rows share one change time (a real test of key-based paging)",
          len({r["source_updated_at"] for r in lines}) < len(lines) / 2)
    for lim in (1, 2, 7, 1000):
        e2 = pull(db, "order_lines", limit=lim)
        check(f"order_lines: limit {lim} returns the same rows in the same order",
              [r["source_order_line_id"] for r in records(e2)] == [r["source_order_line_id"] for r in allrec] and not TC.sequence_errors(e2))
    ref = TC.pull_all(allrec, "order_lines", "2000-01-01T00:00:00.000Z", envs[0]["updated_until"], 3)
    check("order_lines: pages are identical to the contract's reference pager (serve())", [x["data"] for x in ref] == [x["data"] for x in envs])
    whv = dict(x.split("|") for x in q(db, "select reference || '|' || reason from omnispace_api.v_withheld where entity = 'order_lines'").splitlines())
    want_wh = {S[k][2]: v for k, v in wh.items()}
    check("withheld: line discounts not adding up (s4: code capped at 1500.00 of 2000.00), refused tax (s12) and a 66-character order number (s13) are listed, and only they",
          whv == want_wh, whv)
    dele = [r for r in allrec if r["is_deleted"]]
    check("order_lines: no line is sent as a deletion (rev2 has no exclusion list or deletion log; s11 is sent normally)",
          not dele and str(6011 * 10 + 1) in got, len(dele))
    whn = q(db, "select reference || '|' || net_amount from omnispace_api.v_withheld where entity = 'order_lines' and reference = 'PSG-T-0004' order by record_key")
    check("withheld: v_withheld carries net_amount (line gross minus stored discount) for acceptance check 4.4",
          whn.splitlines() == ["PSG-T-0004|3000.00", "PSG-T-0004|0.00"], whn)

    # ---------- returns
    renvs = pull(db, "returns", limit=2); rets = records(renvs)
    e = envelope_errors(renvs, "return_line")
    check("returns: pages and records valid; page and sequence checks pass", not e, e[:3])
    R = {r["source_return_line_id"]: r for r in rets}
    want_keys = {str(rid * 10 + n + 1) for rid, _, _, _, _, items, _, _, _ in RET if rid != 9005 for n in range(len(items))}
    check("returns: one record per return line, except the return whose refund is above the returned subtotal",
          set(R) == want_keys, f"{sorted(set(R) ^ want_keys)}")
    check("returns: refund split over the return's lines by the returned items' subtotal (r2: 333.33 + 666.67)",
          R.get("90021", {}).get("refund_amount") == "333.33" and R.get("90022", {}).get("refund_amount") == "666.67")
    check("returns: refund split by discounted line value (r7: 2700.00 and 800.00 share 1000.00 as 771.43 + 228.57)",
          R.get("90071", {}).get("refund_amount") == "771.43" and R.get("90072", {}).get("refund_amount") == "228.57",
          (R.get("90071", {}).get("refund_amount"), R.get("90072", {}).get("refund_amount")))
    check("returns: a refund of exactly the line's discounted value (r1: 2902.18) is sent, with keys linking to the sale line",
          R.get("90011", {}).get("refund_amount") == "2902.18" and R["90011"]["source_order_id"] == "PSG-T-0001"
          and R["90011"]["source_order_line_id"] == str(item_id("s1", 4001)) and R["90011"]["source_product_id"] == "4001")
    check("returns: Approved and Completed count; Pending and Rejected returns are sent with is_deleted true",
          [R[k]["is_deleted"] for k in ("90011", "90021", "90031", "90041", "90061", "90071")] == [False, False, True, True, False, False])
    check("returns: reason is ProGear's fixed category (return_reason), never the customer's free text",
          all(R[str(rid * 10 + 1)]["reason"] == cat for rid, _, _, _, _, _, _, cat, _ in RET if str(rid * 10 + 1) in R))
    check("returns: tax_refunded 0.00, restocked from return_items.restock, channel from the sale",
          all(r["tax_refunded"] == "0.00" for r in rets)
          and R["90021"]["restocked"] is False and R["90022"]["restocked"] is True and R["90021"]["channel_type"] == "Walk-in")
    check("returns: returned_at is approved_at (r1: request + 2 h), or return_date when approved_at is not set (r2)",
          R["90011"]["returned_at"] == manila_iso("2026-12-11 12:00:00") and R["90021"]["returned_at"] == manila_iso("2026-12-11 11:00:00"),
          (R["90011"]["returned_at"], R["90021"]["returned_at"]))
    check("returns: no customer text (reason with a name and phone) appears", not PII.search(json.dumps(rets)))
    w = q(db, "select reference || '|' || reason from omnispace_api.v_withheld where entity = 'returns'")
    check("withheld: the return refunding more than its items' subtotal is listed (REFUND_EXCEEDS_RETURNED_SUBTOTAL)",
          w == "RT-T-0005|REFUND_EXCEEDS_RETURNED_SUBTOTAL", w)

    # ---------- products
    penvs = pull(db, "products", limit=3); prods = records(penvs)
    e = envelope_errors(penvs, "product")
    check("products: pages and records valid; page and sequence checks pass", not e, e[:3])
    P = {r["source_product_id"]: r for r in prods}
    check("products: one record per variant", set(P) == {str(v) for v in VAR}, sorted(P))
    check("products: name with size, colour and material; department as category; brand; SKU; list price",
          P["4002"]["product_name"] == "Fictional Runner (43, Black, Mesh)" and P["4004"]["product_name"] == "Fictional Bag"
          and P["4001"]["category"] == "Footwear (test)" and P["4001"]["brand"] == "Fictional Run" and P["4006"]["brand"] is None
          and P["4003"]["sku"] == "TST-TEE-M" and P["4001"]["list_price"] == "3000.00")
    check("products: standard cost = the latest cost layer by received_at (4001: 2000.00 of 20 Nov, not 1800.00 of 1 Nov), else not_tracked",
          (P["4001"]["unit_cost"], P["4001"]["cost_basis"], P["4003"]["unit_cost"], P["4002"]["unit_cost"], P["4004"]["unit_cost"],
           P["4004"]["cost_basis"]) == ("2000.00", "standard", "320.01", "2100.50", None, "not_tracked"),
          (P["4001"]["unit_cost"], P["4003"]["unit_cost"], P["4002"]["unit_cost"], P["4004"]["unit_cost"]))
    check("products: is_active false for an inactive variant", P["4005"]["is_active"] is False and P["4001"]["is_active"] is True)

    # ---------- inventory
    ienvs = pull(db, "inventory_snapshots", limit=3); inv = records(ienvs)
    e = envelope_errors(ienvs, "inventory_snapshot")
    check("inventory_snapshots: pages and records valid; page and sequence checks pass", not e, e[:3])
    I = {r["source_product_id"]: r for r in inv}
    want_inv = {str(v): [0, 0] for v in VAR}
    for (v, l), (oh, rs) in STOCK.items(): want_inv[str(v)][0] += oh; want_inv[str(v)][1] += rs
    check("inventory_snapshots: one per variant, stock summed over both locations",
          {k: [r["quantity_on_hand"], r["quantity_reserved"]] for k, r in I.items()} == want_inv)
    today = q(db, "select (now() at time zone 'Asia/Manila')::date")
    daystart = q(db, "select omnispace_api.iso(omnispace_api.manila_day_start())")
    check("inventory_snapshots: snapshot_date is today in Manila; reorder_level null; cost as in products",
          all(r["snapshot_date"] == today and r["reorder_level"] is None for r in inv) and I["4001"]["unit_cost"] == "2000.00")
    check("inventory_snapshots: stock unchanged for two days still carries today's Manila day start (midnight rollover)",
          I["4004"]["source_updated_at"] == daystart and all(r["source_updated_at"] >= daystart for r in inv), I["4004"]["source_updated_at"])

    # ---------- control totals
    cenvs = pull(db, "control_totals", limit=2); ct = records(cenvs)
    e = envelope_errors(cenvs, "control_total")
    check("control_totals: pages and records valid; page and sequence checks pass", not e, e[:3])
    C = {r["control_date"]: r for r in ct}
    want_ct = {}
    for s in SALES:
        gross, disc, ship, tax = sale_calc(s)
        w = want_ct.setdefault(s[3][:10], [0, 0])
        if s[4] == "Completed":
            w[0] += len(s[12]); w[1] += max(sum(gross) - disc, 0)
    check("control_totals: per Manila date, Completed lines and gross minus discount, no tax or delivery (7.1, R8)",
          {d: [r["order_lines"], int(Decimal(r["net_sales"]) * 100)] for d, r in C.items()} == want_ct)
    line_net = {}
    for r in lines:
        if r["order_status"] == "Completed":
            d = (datetime.strptime(r["order_ts"], "%Y-%m-%dT%H:%M:%S.%fZ") + timedelta(hours=8)).date().isoformat()
            x = line_net.setdefault(d, [0, Decimal(0)]); x[0] += 1
            x[1] += Decimal(r["unit_price"]) * r["quantity"] - Decimal(r["discount_amount"])
    diff = sorted(d for d, r in C.items() if [r["order_lines"], Decimal(r["net_sales"])] != line_net.get(d, [0, Decimal(0)]))
    check("control_totals: sent lines reconcile exactly on every date except the one holding withheld sales (12 Dec)",
          diff == ["2026-12-12"], diff)
    check("control_totals: Manila day boundary: s6 (23:59:59.999) counts on 10 Dec, s14 (00:00:00.000) on 11 Dec",
          C["2026-12-10"]["order_lines"] == want_ct["2026-12-10"][0] and C["2026-12-11"]["order_lines"] == want_ct["2026-12-11"][0]
          and want_ct["2026-12-11"][0] >= 1)
    check("control_totals: s11 (11 Dec) is counted like any other sale", C["2026-12-11"]["net_sales"] == money(want_ct["2026-12-11"][1]))

    for ent in ("expenses", "targets"):
        e1 = pull(db, ent)[0]
        check(f"{ent}: an empty, valid page (declared false in meta)", e1["count"] == 0 and not valid("envelope", e1)
              and not TC.unsupported_errors(meta, e1))

    # ---------- request errors
    def err(args):
        rc, out, er = psql(db, f"select omnispace_api.get_page({args});", ok_fail=True)
        m = re.search(r"ERROR:\s+(\w+)", er); return m.group(1) if m else "NO_ERROR"
    T = "'2026-12-01T00:00:00.000Z'"
    cases = [("'bogus', " + T, "UNKNOWN_ENTITY"), ("'order_lines', '2026-12-01T00:00:00Z'", "BAD_UPDATED_SINCE"),
             ("'order_lines', '2026-12-01T00:00:00.000+08:00'", "BAD_UPDATED_SINCE"), ("'order_lines', null", "BAD_UPDATED_SINCE"),
             ("'order_lines', " + T + ", null, '2026-12-02'", "BAD_UPDATED_UNTIL"),
             ("'order_lines', " + T + ", ''", "BAD_AFTER_KEY"), ("'order_lines', " + T + ", ' x'", "BAD_AFTER_KEY"),
             ("'order_lines', " + T + ", E'x\\t'", "BAD_AFTER_KEY"), ("'order_lines', " + T + ", repeat('a', 65)", "BAD_AFTER_KEY"),
             ("'order_lines', " + T + ", null, null, 0", "BAD_LIMIT"), ("'order_lines', " + T + ", null, null, 1001", "BAD_LIMIT"),
             ("'order_lines', " + T + ", null, null, null", "BAD_LIMIT"),
             ("'order_lines', '2026-02-30T00:00:00.000Z'", "IMPOSSIBLE_DATE"), ("'order_lines', '2026-13-01T00:00:00.000Z'", "IMPOSSIBLE_DATE"),
             ("'order_lines', '2026-12-01T24:00:00.000Z'", "IMPOSSIBLE_DATE"),
             ("'order_lines', " + T + ", null, '2026-12-01T24:00:00.000Z'", "IMPOSSIBLE_DATE"),
             ("'order_lines', " + T + ", null, '2026-11-30T23:59:59.999Z'", "UPDATED_UNTIL_BEFORE_SINCE")]
    bad = [(a, x, err(a)) for a, x in cases if err(a) != x]
    check(f"errors: all {len(cases)} malformed requests give the contract's error code", not bad, bad[:3])
    code = psql(db, "\\set VERBOSITY verbose\nselect omnispace_api.get_page('bogus', " + T + ");", ok_fail=True)[2]
    check("errors: they carry SQLSTATE PT400, which the Data API returns as HTTP 400", "PT400" in code, code[:120])
    check("errors: a 64-character after_key is accepted", err("'order_lines', " + T + ", repeat('a', 64)") == "NO_ERROR")
    e0 = j(db, "select omnispace_api.get_page('order_lines', '2026-12-01T00:00:00.000Z');")
    g, u = (datetime.strptime(e0[x], "%Y-%m-%dT%H:%M:%S.%fZ") for x in ("generated_at", "updated_until"))
    check("requests: updated_until defaults to now minus 60 seconds", timedelta(seconds=59.9) < g - u < timedelta(seconds=60.1))
    return lines

def incremental(db):
    """Change tracking end to end: what the next sync sees after edits in ProGear's tables (cancel, don't delete: Q13)."""
    t0 = q(db, "select omnispace_api.iso(now())"); psql(db, "select pg_sleep(0.01);")
    psql(db, f"update public.sale_items set quantity = 2, subtotal = 6000 where id = {item_id('s1', 4001)};")   # s1 line only
    psql(db, "update public.sales set status = 'Completed' where id = 6009;")                                  # s9 Pending -> Completed
    psql(db, "update public.sales set status = 'Cancelled' where id = 6016;")                                  # s16 cancelled
    psql(db, f"insert into public.sale_item_cost_layers (sale_item_id, cost_layer_id, quantity, unit_cost) values ({item_id('s2', 4001)}, 8002, 1, 2000);")
    psql(db, "insert into public.discount_code_brands (discount_code_id, brand_id) values (7002, 2002);")      # s3's code list edited
    psql(db, "update public.product_variants set price = 3100 where id = 4002;")                              # variant price change
    psql(db, "update public.returns set status = 'Approved' where id = 9003;")                                 # pending -> approved
    psql(db, "update public.returns set refund_amount = 1200 where id = 9002;")                                # second partial refund
    psql(db, "update public.returns set return_reason = 'Damaged' where id = 9004;")                           # category corrected
    psql(db, "update public.inventory_stock set quantity_on_hand = 9 where variant_id = 4002 and location_id = 5002;")
    psql(db, "select pg_sleep(0.01);"); t1 = q(db, "select omnispace_api.iso(now())")
    inc = records(pull(db, "order_lines", since=t0, until=t1, limit=2))
    by = {r["source_order_line_id"]: r for r in inc}
    k1 = {str(item_id("s1", v)) for v, _ in S["s1"][12]}
    check("incremental: editing one line re-sends every line of its sale (its shipping and tax shares change)", k1 <= set(by))
    s1 = [by[k] for k in sorted(k1) if k in by]
    check("incremental: s1's stored discounts, shipping and tax still add up to the sale's amounts",
          sum(Decimal(r["discount_amount"]) for r in s1) == Decimal("150.00") and sum(Decimal(r["shipping_fee"]) for r in s1) == Decimal("150.00")
          and sum(Decimal(r["tax_amount"]) for r in s1) == Decimal("552.00") and by[str(item_id("s1", 4001))]["quantity"] == 2)
    check("incremental: a status change (s9 Pending -> Completed) re-sends the sale as Completed",
          by.get(str(item_id("s9", 4004)), {}).get("order_status") == "Completed")
    check("incremental: a cancelled sale (s16) is re-sent as Cancelled", by.get(str(item_id("s16", 4005)), {}).get("order_status") == "Cancelled")
    k2 = str(item_id("s2", 4001))
    check("incremental: a cost layer recorded later re-sends the line, now at_sale (1800.00 + 2000.00) / 2 = 1900.00",
          by.get(k2, {}).get("unit_cost") == "1900.00" and by[k2]["cost_basis"] == "at_sale")
    check("incremental: a cost layer on one line re-sends its sibling too (s2)", str(item_id("s2", 4004)) in by)
    k3 = {str(item_id("s3", v)) for v, _ in S["s3"][12]}
    check("incremental: editing a code's product list changes no stored discount, so s3 is not re-sent", not (k3 & set(by)))
    expected_keys = k1 | {str(item_id("s9", 4004)), str(item_id("s16", 4005))} | {str(item_id("s2", v)) for v, _ in S["s2"][12]}
    check("incremental: untouched sales are not re-sent", set(by) <= expected_keys, sorted(set(by) - expected_keys))
    prod = {r["source_product_id"]: r for r in records(pull(db, "products", since=t0, until=t1))}
    check("incremental: a variant price change re-sends that product (product_variants.updated_at from 010)",
          prod.get("4002", {}).get("list_price") == "3100.00", sorted(prod))
    rets = {r["source_return_line_id"]: r for r in records(pull(db, "returns", since=t0, until=t1))}
    r3 = rets.get("90031", {})
    check("incremental: a return moved from Pending to Approved is re-sent as counted, returned_at = the approval time ProGear sets",
          r3.get("is_deleted") is False and r3.get("returned_at", "") >= t0, r3.get("returned_at"))
    check("incremental: a second partial refund re-sends the return with the new split (1200.00 = 400.00 + 800.00)",
          rets.get("90021", {}).get("refund_amount") == "400.00" and rets.get("90022", {}).get("refund_amount") == "800.00")
    check("incremental: a corrected return category is re-sent", rets.get("90041", {}).get("reason") == "Damaged")
    check("incremental: a change to a returned sale line re-sends its return lines (their refund split reads it)", "90011" in rets)
    inv = {r["source_product_id"]: r for r in records(pull(db, "inventory_snapshots", since=t0, until=t1))}
    check("incremental: a stock change re-sends that variant's snapshot with the new sum", inv.get("4002", {}).get("quantity_on_hand") == 9)
    cts = {r["control_date"]: r for r in records(pull(db, "control_totals", since=t0, until=t1))}
    want = {}
    for d in ("2026-12-10", "2026-12-11", "2026-12-12"):
        n, g = (int(x) for x in q(db, f"""select count(*) || '|' || coalesce(sum(round(i.quantity * i.unit_price * 100)), 0)
            from public.sale_items i join public.sales s on s.id = i.sale_id
            where (s.order_date at time zone 'Asia/Manila')::date = '{d}' and s.status = 'Completed'""").split("|"))
        dsc = int(q(db, f"""select coalesce(sum(round(discount * 100)), 0) from public.sales where (order_date at time zone 'Asia/Manila')::date = '{d}'
              and status = 'Completed'"""))
        want[d] = (n, money(g - dsc))
    check("incremental: 10 Dec (line edited, cost added), 11 Dec (s9 completed) and 12 Dec (s16 cancelled) totals are re-sent and correct",
          all(d in cts and (cts[d]["order_lines"], cts[d]["net_sales"]) == want[d] for d in want),
          {d: (cts.get(d, {}).get("order_lines"), cts.get(d, {}).get("net_sales"), want[d]) for d in want})
    check("incremental: dates with no change (1-9 Dec) are not re-sent", not any(d < "2026-12-10" for d in cts), sorted(cts))
    # a day whose Completed sales are all cancelled: the day must be re-sent, now with 0 lines
    d0 = S["b0"][3][:10]; ids = [s[1] for s in SALES if s[13].get("bulk") and s[3][:10] == d0]
    t4 = q(db, "select omnispace_api.iso(now())"); psql(db, "select pg_sleep(0.01);")
    psql(db, f"update public.sales set status = 'Cancelled' where id in ({', '.join(map(str, ids))});")
    c4 = {r["control_date"]: r for r in records(pull(db, "control_totals", since=t4))}
    check(f"incremental: cancelling every sale of one day ({d0}) re-sends that day's total as 0 lines and 0.00",
          set(c4) == {d0} and c4[d0]["order_lines"] == 0 and c4[d0]["net_sales"] == "0.00", c4)
    psql(db, "select pg_sleep(0.01);"); t3 = q(db, "select omnispace_api.iso(now())"); psql(db, "select pg_sleep(0.01);")
    later = records(pull(db, "order_lines", since=t3))
    check("incremental: a sync starting after the edits returns nothing new", later == [], len(later))

def gateway(db):
    sync, other = "00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"
    psql(db, f"insert into auth.users (id, email) values ('{sync}', 'sync@example.test'), ('{other}', 'other@example.test');"
             f"insert into omnispace_sync.allowed_user (user_id) values ('{sync}');")
    as_ = lambda uid, role: (f"select set_config('request.jwt.claims', '{{\"sub\":\"{uid}\",\"role\":\"{role}\"}}', false); set role {role};")
    rc, out, er = psql(db, as_(sync, "authenticated") + " select omnispace_sync.get_page('order_lines', '2000-01-01T00:00:00.000Z', null, null, 2);", ok_fail=True)
    env = json.loads(out.splitlines()[-1]) if rc == 0 else {}
    check("030: the allow-listed sync user reads a page through omnispace_sync.get_page", rc == 0 and env.get("count") == 2, er[:150])
    rc, out, er = psql(db, as_(sync, "authenticated") + " select omnispace_sync.meta();", ok_fail=True)
    check("030: the sync user reads meta through omnispace_sync.meta", rc == 0 and '"PSG"' in out, er[:150])
    rc, out, er = psql(db, as_(other, "authenticated") + " select omnispace_sync.get_page('order_lines', '2000-01-01T00:00:00.000Z');", ok_fail=True)
    check("030: any other signed-in user is refused", rc != 0 and "sync access denied" in er, er[:150])
    rc, out, er = psql(db, "set role anon; select omnispace_sync.get_page('order_lines', '2000-01-01T00:00:00.000Z');", ok_fail=True)
    check("030: anon cannot call the gateway", rc != 0 and "permission denied" in er, er[:150])
    for role in ("anon", "authenticated", "service_role"):
        rc, out, er = psql(db, as_(sync, role) + " select omnispace_api.get_page('order_lines', '2000-01-01T00:00:00.000Z');", ok_fail=True)
        check(f"020: {role} cannot call omnispace_api.get_page directly", rc != 0 and "permission denied" in er, er[:120])
        for obj in ("omnispace_api.v_order_lines", "omnispace_api.v_withheld", "omnispace_api.config"):
            rc, out, er = psql(db, as_(sync, role) + f" select count(*) from {obj};", ok_fail=True)
            if not check(f"020/010: {role} cannot read {obj}", rc != 0 and "permission denied" in er, er[:120]): pass
    n = q(db, "select count(*) from information_schema.role_table_grants where table_schema = 'omnispace_api' and grantee in ('PUBLIC','anon','authenticated','service_role')")
    check("no API role holds any privilege on an omnispace_api table or view", n == "0", n)
    n = q(db, "select count(*) from pg_proc where pronamespace = 'omnispace_api'::regnamespace and proname in ('meta','get_page') and prosecdef and proconfig @> array['search_path=\"\"']")
    check("meta() and get_page() are SECURITY DEFINER with an empty search_path", n == "2", n)
    n = q(db, "select count(*) from pg_proc p where pronamespace = 'omnispace_api'::regnamespace and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))")
    check("no omnispace_api function is executable by anon, authenticated or service_role", n == "0", n)
    n = q(db, """select (not rolcanlogin)::text || '|' || has_function_privilege('omnispace_reader', 'omnispace_api.get_page(text,text,text,text,integer)', 'execute')::text
                 || '|' || has_function_privilege('omnispace_reader', 'omnispace_api.meta()', 'execute')::text
                 || '|' || (select count(*) from information_schema.role_table_grants where grantee = 'omnispace_reader')
                 from pg_roles where rolname = 'omnispace_reader'""")
    check("020: omnispace_reader exists, cannot sign in, may run meta() and get_page() only, and holds no table rights", n == "true|true|true|0", n)
    psql(db, f"insert into public.customers (full_name, auth_user_id) values ('Sync account (test)', '{sync}');")
    a42 = q(db, ACC["4.2"])
    check("acceptance 4.2 (onboarding doc) returns: sync email, false, 1, 0", a42 == "sync@example.test|f|1|0", a42)
    rc, out, er = psql(db, ACC["4.5a"], ok_fail=True)
    check("acceptance 4.5: authenticated (not allow-listed) gets 'OmniSpace sync access denied'", rc != 0 and "OmniSpace sync access denied" in er, er[:150])
    rc, out, er = psql(db, ACC["4.5b"], ok_fail=True)
    check("acceptance 4.5: anon gets 'permission denied for schema omnispace_sync'", rc != 0 and "permission denied for schema omnispace_sync" in er, er[:150])

# fingerprint of ProGear's own schema; `own` leaves out exactly what 010 is meant to add
def FP(own=False):
    col = (" and not (column_name = 'updated_at' and table_name in ('product_variants','purchase_items','sales','sale_items',"
           "'returns','return_items'))") if own else ""
    trg = " and tgname <> 'trg_omnispace_updated_at'" if own else ""
    idx = " and c.relname not in ('sales_updated_at_id_idx', 'sale_items_updated_at_id_idx')" if own else ""
    return f"""select md5(string_agg(x, ',' order by x)) from (
  select table_name||'.'||column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,'') x from information_schema.columns where table_schema = 'public'{col}
  union all select conrelid::regclass||':'||conname||':'||pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
  union all select tgrelid::regclass||':'||tgname||':'||tgenabled::text from pg_trigger where not tgisinternal and tgrelid::regclass::text not like 'omnispace%'{trg}
  union all select p.oid::regprocedure::text||':'||md5(p.prosrc)||':'||coalesce(array_to_string(p.proacl,','),'') from pg_proc p where p.pronamespace = 'public'::regnamespace
  union all select schemaname||'.'||tablename||':'||policyname||':'||coalesce(qual,'')||':'||coalesce(with_check,'') from pg_policies where schemaname = 'public'
  union all select c.relname||':'||c.relkind::text||':'||coalesce(array_to_string(c.relacl,','),'') from pg_class c where c.relnamespace = 'public'::regnamespace{idx}
  union all select nspname||':'||coalesce(array_to_string(nspacl,','),'') from pg_namespace where nspname = 'public') s"""
FP_API = """select md5(string_agg(x, ',' order by x)) from (
  select c.relname||':'||c.relkind::text||':'||coalesce(array_to_string(c.relacl,','),'')||':'||coalesce(pg_get_viewdef(c.oid),'') x from pg_class c where c.relnamespace='omnispace_api'::regnamespace
  union all select p.oid::regprocedure::text||':'||md5(p.prosrc)||':'||coalesce(array_to_string(p.proacl,','),'') from pg_proc p where p.pronamespace='omnispace_api'::regnamespace
  union all select source_status||order_status from omnispace_api.status_map union all select key||value from omnispace_api.config) s"""
DATA = """select md5(string_agg(t, ',' order by t)) from (select 'sales'||(s.id, s.order_number, s.order_date, s.status, s.customer_id, s.subtotal, s.discount, s.delivery_fee, s.tax_amount, s.sales_channel, s.created_at)::text t from public.sales s
  union all select 'items'||(i.id, i.sale_id, i.variant_id, i.quantity, i.unit_price, i.subtotal)::text from public.sale_items i
  union all select 'ret'||(r.id, r.sale_id, r.return_number, r.return_date, r.status, r.refund_amount)::text from public.returns r
  union all select 'prod'||(p.id, p.name, p.updated_at)::text from public.products p
  union all select 'stockts'||(st.variant_id, st.location_id, st.updated_at)::text from public.inventory_stock st
  union all select 'stock'||(st.variant_id, st.location_id, st.quantity_on_hand, st.quantity_reserved)::text from public.inventory_stock st) x"""

def blocks(path):
    """The numbered blocks of the shipped check files ("-- 2.1 ...", "-- 4.4 ..."), run exactly as written."""
    out, cur = {}, None
    for ln in Path(path).read_text().splitlines():
        m = re.match(r"^-- (\d\.\d) ", ln)
        if m: cur = m.group(1); out[cur] = ""; continue
        if cur and not ln.startswith("--"): out[cur] += ln + "\n"
    return out
PRE = blocks(A.preflight)
ACC = blocks(A.acceptance)
_b = [l for l in ACC.pop("4.5").splitlines() if l.startswith("begin;")]
ACC["4.5a"], ACC["4.5b"] = _b[0], _b[1]

FIX = {}
def load(db, s010, s020):
    """Fresh copy of ProGear's schema, fixtures, then 010, then bulk sales, then 020. Returns (rc, stderr)."""
    fresh(db)
    psql(db, catalog_sql() + "".join(sale_sql(s) for s in SALES if not s[13].get("bulk")) + returns_sql())
    FIX["pre"] = {k: psql(db, v, ok_fail=True) for k, v in PRE.items()}
    FIX["fp0"], FIX["fp0_own"], FIX["data0"] = q(db, FP()), q(db, FP(own=True)), q(db, DATA)
    rc, _, er = runfile(db, s010, ok_fail=True)
    if rc: return rc, er
    FIX["fp1"], FIX["fp1_own"], FIX["data1"] = q(db, FP()), q(db, FP(own=True)), q(db, DATA)
    psql(db, "begin;\n" + "".join(sale_sql(s) for s in SALES if s[13].get("bulk")) + "commit;")
    psql(db, """alter table public.inventory_stock disable trigger trg_omnispace_set_updated_at;
        update public.inventory_stock set updated_at = now() - interval '2 days' where variant_id = 4004;
        alter table public.inventory_stock enable trigger trg_omnispace_set_updated_at;""")
    FIX["fp_pre020"] = q(db, FP())
    rc, _, er = runfile(db, s020, ok_fail=True)
    return rc, er

def main():
    print(f"schema: {A.schema}\n010:    {A.s010}\n020:    {A.s020}\n030:    {A.s030}\n")
    build_template()
    # ---------------------------------------------------------------- the earlier scripts, for comparison
    fresh("psg_old")
    psql("psg_old", catalog_sql() + "".join(sale_sql(s) for s in SALES if not s[13].get("bulk")))
    rc_o = runfile("psg_old", A.old010, ok_fail=True)[0] or runfile("psg_old", A.old020, ok_fail=True)[0]
    if rc_o == 0:
        old = {r["source_order_line_id"]: r for r in records(pull("psg_old", "order_lines"))}
        o1 = [old.get(str(item_id("s1", v))) for v, _ in S["s1"][12]]
        check("EARLIER 020, for comparison: on the online sale s1 it sends tax 0.00, shipping 0.00 and channel null (the faults this version fixes)",
              all(r and r["tax_amount"] == "0.00" and r["shipping_fee"] == "0.00" and r["channel_type"] is None for r in o1))
        o3 = {old[str(item_id("s3", v))]["discount_amount"] for v, _ in S["s3"][12] if str(item_id("s3", v)) in old}
        check("EARLIER 020, for comparison: it spreads s3's brand-only discount over the other brand's line too", "0.00" not in o3, o3)
    else:
        check("EARLIER 010/020 install on the live schema (for the comparison)", False)
    # ---------------------------------------------------------------- install
    rc, er = load("psg_rev2", A.s010, A.s020)
    pre = FIX["pre"]
    check("pre-flight 2.1 (shipped file) finds the 13 tables", pre["2.1"][0] == 0 and len(pre["2.1"][1].splitlines()) == 13, pre["2.1"][1])
    check("pre-flight 2.2 finds the 9 columns", pre["2.2"][0] == 0 and len(pre["2.2"][1].splitlines()) == 9, pre["2.2"][1])
    check("pre-flight 2.3 lists only allowed statuses", pre["2.3"][0] == 0 and all(
          l.split("|")[1] in (STATUS if l.startswith("sales") else ("Pending", "Approved", "Rejected", "Completed"))
          for l in pre["2.3"][1].splitlines()), pre["2.3"][1])
    check("pre-flight 2.4 finds nothing of OmniSpace installed", pre["2.4"] == (0, "", ""), pre["2.4"])
    check("pre-flight 2.5 lists exactly the sale whose line discounts do not add up (s4, which 020 then withholds)",
          [l.split("|")[0] for l in pre["2.5"][1].splitlines()] == ["PSG-T-0004"], pre["2.5"][1])
    check("010 rev2 installs on ProGear's live schema export of 14 Dec 2026 with fictional sales already present", "fp1" in FIX, er[:300])
    check("020 rev2 installs after 010 rev2", rc == 0, er[:300])
    if rc: return 1
    db = "psg_rev2"
    check("010 changes no existing value (sales, sale_items, returns, stock, and ProGear's own updated_at on products and stock)", FIX["data1"] == FIX["data0"])
    check("010 adds only its 6 columns, 6 triggers and 2 indexes to public (everything else identical, ProGear's triggers enabled as before)",
          FIX["fp1_own"] == FIX["fp0_own"] and FIX["fp1"] != FIX["fp0"])
    n = q(db, "select string_agg(table_name, ',' order by table_name) from information_schema.columns where table_schema = 'public' and column_name = 'updated_at' and table_name in ('product_variants','purchase_items','sales','sale_items','returns','return_items')")
    check("010 adds updated_at to exactly the 6 tables in the onboarding doc", n == "product_variants,purchase_items,return_items,returns,sale_items,sales", n)
    a43 = q(db, ACC["4.3"]).splitlines()
    check("acceptance 4.3 (shipped file) returns the 8 expected rows", len(a43) == 8 and sum("trg_omnispace_updated_at" in l for l in a43) == 6
          and "products|trg_omnispace_set_updated_at" in a43 and "purchases|trg_omnispace_set_updated_at" in a43, a43)
    check("010 backfill: an existing sale's change time is its order time (s2)",
          q(db, "select omnispace_api.iso(updated_at) from public.sales where id = 6002") == manila_iso("2026-12-10 11:00:00"))
    check("010 backfill: a return's change time is its latest recorded time (r1: approved_at)",
          q(db, "select omnispace_api.iso(updated_at) from public.returns where id = 9001") == manila_iso(ret_approved(9001)))
    psql(db, "update public.product_variants set sku = sku where id = 4006;")
    check("010's trigger stamps an edited row (product_variants.updated_at moves to now)",
          q(db, "select (updated_at > now() - interval '1 minute')::text from public.product_variants where id = 4006") == "true")
    psql(db, "update public.products set name = name where id = 3004;")
    check("010 leaves ProGear's own trigger working: products.updated_at still set by trg_omnispace_set_updated_at",
          q(db, "select (updated_at > now() - interval '1 minute')::text from public.products where id = 3004") == "true")
    psql(db, "insert into public.product_variants (id, product_id, sku, price) values (4099, 3004, 'TST-NEW', 1);")
    check("010 leaves ProGear's own triggers working: a new variant still gets its stock rows (initialize_variant_inventory)",
          q(db, "select count(*) from public.inventory_stock where variant_id = 4099") == "2")
    psql(db, "delete from public.product_variants where id = 4099;")
    fp_before = q(db, FP())
    rc, _, er = runfile(db, A.s010, ok_fail=True)
    check("010 run a second time stops with a clear message and changes nothing", rc != 0 and "already has an updated_at" in er
          and q(db, FP()) == fp_before, er[:200])
    api1 = q(db, FP_API)
    rc2, _, er2 = runfile(db, A.s020, ok_fail=True)
    check("020 runs a second time without error and changes nothing", rc2 == 0 and q(db, FP_API) == api1, er2[:200])
    rc3, _, er3 = runfile(db, A.s030, ok_fail=True); rc4, _, er4 = runfile(db, A.s030, ok_fail=True)
    check("030 (unchanged since v1.3) installs on top of 020 rev2, twice", rc3 == 0 and rc4 == 0, (er3 or er4)[:200])
    check("020 and 030 change nothing in public (columns, constraints, triggers, functions, policies, grants)",
          q(db, FP()) == FIX["fp_pre020"])
    m41 = j(db, ACC["4.1"])
    check("acceptance 4.1 (shipped file): meta shows every value the onboarding doc lists",
          {k: m41.get(k) for k in ("organization_code", "contract_version", "adapter_version", "timezone", "currency_code",
                                   "order_time_precision", "tax_basis")} ==
          dict(organization_code="PSG", contract_version="1.3", adapter_version="1.3-rev2", timezone="Asia/Manila",
               currency_code="PHP", order_time_precision="datetime", tax_basis="exclusive"), m41)
    rc, out, er = psql(db, ACC["4.4"], ok_fail=True)
    check("acceptance 4.4 (shipped file) runs and lists the withheld records by entity and reason, and lines without cost by entity",
          rc == 0 and "order_lines|DISCOUNT_LINES_MISMATCH:|2|3000.00" in out and "returns|REFUND_EXCEEDS_RETURNED_SUBTOTAL:|1|5000.00" in out
          and re.search(r"^order_lines\|\d+$", out, re.M), (out or er)[:400])
    psql(db, "select pg_sleep(0.01);")
    suite(db); gateway(db); incremental(db)
    # ---------------------------------------------------------------- rollback with the shipped files, on a separate copy
    # omnispace_reader is a cluster-wide role: drop the other local test databases first, so the rollback sees what a
    # single Supabase project would (one database).
    for d in ("psg_old", db): psql("postgres", f"drop database if exists {d};")
    load("psg_rb", A.s010, A.s020); runfile("psg_rb", A.s030)
    rc0, _, er0 = runfile("psg_rb", A.r010, ok_fail=True)
    check("rollback: 010's rollback refuses while the adapter is installed, and changes nothing", rc0 != 0 and "Remove 030" in er0, er0[:200])
    rc9, _, er9 = runfile("psg_rb", A.r020, ok_fail=True)
    check("rollback: 020's rollback refuses while 030 is installed", rc9 != 0 and "Remove 030" in er9, er9[:200])
    d_before = q("psg_rb", DATA)
    rc4, _, er4 = runfile("psg_rb", A.r030, ok_fail=True)
    rc5, _, er5 = runfile("psg_rb", A.r020, ok_fail=True)
    rc6, _, er6 = runfile("psg_rb", A.r010, ok_fail=True)
    check("rollback: 030, then 020, then 010 rollback files run without error", rc4 == 0 and rc5 == 0 and rc6 == 0, (er4 or er5 or er6)[:200])
    check("rollback: ProGear's schema is back exactly as before 010", q("psg_rb", FP()) == FIX["fp0"])
    n = q("psg_rb", "select count(*) from pg_namespace where nspname in ('omnispace_api','omnispace_sync')") + "|" + \
        q("psg_rb", "select count(*) from pg_roles where rolname = 'omnispace_reader'")
    check("rollback: no omnispace_api, omnispace_sync or omnispace_reader is left", n == "0|0", n)
    check("rollback: the rollback files change no ProGear data (sales, lines, returns, products, stock)", q("psg_rb", DATA) == d_before)
    # the onboarding doc's manual removal commands, on another copy
    load("psg_rb2", A.s010, A.s020); runfile("psg_rb2", A.s030)
    rc7, _, er7 = psql("psg_rb2", "delete from omnispace_sync.allowed_user; drop schema omnispace_sync cascade; "
                                   "drop schema omnispace_api cascade; drop role if exists omnispace_reader;", ok_fail=True)
    rc8, _, er8 = runfile("psg_rb2", A.r010, ok_fail=True)
    check("rollback: the onboarding doc's manual removal (drop both schemas, drop role) then the 010 rollback also restores the schema exactly",
          rc7 == 0 and rc8 == 0 and q("psg_rb2", FP()) == FIX["fp0"], (er7 or er8)[:200])
    real_pass, real_fail = list(PASS), list(FAIL)
    print(f"\n{len(real_pass)} passed, {len(real_fail)} failed")
    if A.skip_mutants: return 1 if real_fail else 0
    # ---------------------------------------------------------------- mutants: deliberately broken 020s must fail
    print("\nMutation check: each deliberately broken copy of 020 must be caught by at least one check")
    src = Path(A.s020).read_text()
    MUT = [
      ("line discounts recomputed instead of read", "case when disc_refused then 0 else line_disc_c end as discount_c",
       "case when disc_refused then 0 else div(disc_c * gross_c, nullif(base_gross, 0)) end as discount_c"),
      ("mismatched line discounts sent", "(bad_line_disc or line_disc_sum is distinct from coalesce(disc_c, 0))", "(bad_line_disc)"),
      ("tax sent as 0.00", "'tax_amount',           omnispace_api.money_c(c.tax_line_c)", "'tax_amount',           '0.00'"),
      ("tax weights ignore shipping", "gross_c - discount_c + shipping_c", "gross_c - discount_c"),
      ("shipping capped at the line's gross", "s_floor + case when s_rank <= s_left then 1 else 0 end as shipping_c",
       "least(s_floor + case when s_rank <= s_left then 1 else 0 end, gross_c) as shipping_c"),
      ("channel sent as null", "'channel_type',         case when c.sales_channel in ('Online', 'Walk-in') then c.sales_channel end,",
       "'channel_type',         null,"),
      ("raw customer id as customer_ref", "'PSG-CUST-' || c.customer_id", "c.customer_id::text"),
      ("partly costed line sent as at_sale", "case when cost_q = quantity then", "case when cost_q > 0 then"),
      ("Pending returns counted", "x.status not in ('Approved', 'Completed')", "x.status in ('Rejected')"),
      ("refund above the returned subtotal sent", "when refund_c > ceiling_c then 'REFUND_EXCEEDS_RETURNED_SUBTOTAL'", "when false then 'X'"),
      ("refund split by undiscounted value", "round((si.subtotal - si.discount_amount) / nullif(si.quantity, 0) * ri.quantity * 100) as w_c",
       "round(si.subtotal / nullif(si.quantity, 0) * ri.quantity * 100) as w_c"),
      ("returned_at is the request time", "omnispace_api.iso(coalesce(x.approved_at, x.return_date))", "omnispace_api.iso(x.return_date)"),
      ("return reason sent as null", "then x.return_reason end", "then null end"),
      ("product cost from the oldest layer", "order by k2.received_at desc nulls last", "order by k2.received_at asc nulls last"),
      ("a line's stamp ignores its sibling lines", "max(si.updated_at) over w, max(c.stamp) over w", "si.updated_at, max(c.stamp) over w"),
      ("a cost layer added later does not re-send", "greatest(s.updated_at, max(si.updated_at) over w, max(c.stamp) over w)",
       "greatest(s.updated_at, max(si.updated_at) over w)"),
      ("a return ignores changes to its sale lines", "max(ri.updated_at) over w, max(si.updated_at) over w, s.updated_at)",
       "max(ri.updated_at) over w, s.updated_at)"),
      ("meta without adapter_version", "    'adapter_version',      '1.3-rev2',\n", ""),
      ("v_withheld without net_amount", "round((c.gross_c - coalesce(c.line_disc_c, 0)) / 100.0, 2) as net_amount",
       "round((c.gross_c - coalesce(c.line_disc_c, 0)) / 100.0, 2) as amount"),
      ("hour 24 accepted", "if omnispace_api.iso(v_since) <> p_updated_since", "if false and omnispace_api.iso(v_since) <> p_updated_since"),
      ("no midnight rollover for stock", "vc.stamp, omnispace_api.manila_day_start())", "vc.stamp)"),
    ]
    A.quiet_mutants = True
    caught = 0
    for name, old_s, new_s in MUT:
        assert old_s in src, name
        tmp = Path(tempfile.mkdtemp()) / "020_mutant.sql"; tmp.write_text(src.replace(old_s, new_s))
        PASS.clear(); FAIL.clear()
        try:
            rc, er = load("psg_mut", A.s010, str(tmp))
            if rc: FAIL.append("install")
            else:
                runfile("psg_mut", A.s030); psql("psg_mut", "select pg_sleep(0.01);")
                m41 = json.loads(q("psg_mut", ACC["4.1"]))
                check("acceptance 4.1", m41.get("adapter_version") == "1.3-rev2")
                check("acceptance 4.4", psql("psg_mut", ACC["4.4"], ok_fail=True)[0] == 0)
                suite("psg_mut"); gateway("psg_mut"); incremental("psg_mut")
        except Exception as e:
            FAIL.append(f"crash: {str(e)[:80]}")
        caught += bool(FAIL)
        print(("CAUGHT  " if FAIL else "MISSED  ") + name + (f"   [{len(FAIL)} checks failed, e.g. {FAIL[0]}]" if FAIL else ""))
    print(f"\n{caught} of {len(MUT)} broken versions caught")
    for d in ("psg_mut", "psg_old", "psg_rb", "psg_rb2"): psql("postgres", f"drop database if exists {d};")
    return 1 if real_fail or caught < len(MUT) else 0

if __name__ == "__main__":
    sys.exit(main())
