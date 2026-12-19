#!/usr/bin/env python3
"""Review (do not apply) the proposed catalog description overlay against source facts."""
from __future__ import annotations
import csv, json, re
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MASTER = ROOT / "supabase/initialization/master-data-20261217"
OVERLAY = ROOT / "handoff/PRODUCT_DESCRIPTION_REFRESH_2026-12-15.csv"
OUT = ROOT / "handoff/PRODUCT_DESCRIPTION_REFRESH_REVIEW_2026-12-18.csv"

def rows(name):
    with (MASTER / name).open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))

def norm(v):
    return re.sub(r"\s+", " ", str(v or "")).strip().casefold()

def all_json_strings(obj):
    if isinstance(obj, dict):
        for v in obj.values(): yield from all_json_strings(v)
    elif isinstance(obj, list):
        for v in obj: yield from all_json_strings(v)
    elif obj is not None:
        yield str(obj)

products={int(r['id']):r for r in rows('products.csv')}
brands={int(r['id']):r['name'] for r in rows('brands.csv')}
departments={int(r['id']):r['name'] for r in rows('departments.csv')}
activities={int(r['id']):r['name'] for r in rows('activities.csv')}
product_activities=defaultdict(set)
for r in rows('product_activities.csv'):
    product_activities[int(r['product_id'])].add(int(r['activity_id']))
variants=defaultdict(list)
for r in rows('product_variants.csv'):
    r['attributes_parsed']=json.loads(r['attributes'] or '{}')
    variants[int(r['product_id'])].append(r)

with OVERLAY.open(encoding='utf-8-sig', newline='') as f:
    proposed=list(csv.DictReader(f))
if len(proposed)!=203:
    raise SystemExit(f'FAIL: expected 203 proposed descriptions, found {len(proposed)}')

fields=['product_id','product_name','department','source_brand','proposed_name_matches','proposed_brand_matches','referenced_activities_supported','unsupported_activity_mentions','variant_values_supported','unsupported_variant_claims','description_for_review']
review=[]
for row in proposed:
    pid=int(row['product_id']); product=products.get(pid)
    if product is None or product['name']!=row['product_name']:
        raise SystemExit(f'FAIL: overlay product identity mismatch at ID {pid}')
    brand=brands.get(int(product['brand_id'])) if product['brand_id'] else ''
    desc=row['new_description']
    linked={activities[a] for a in product_activities[pid]}
    mentioned={name for name in activities.values() if norm(name) in norm(desc)}
    unsupported_activities=sorted(a for a in mentioned if a not in linked and not any(norm(a) in norm(source_activity) for source_activity in linked))
    source_values=set()
    source_colors=set(); source_materials=set(); source_sizes=set()
    for variant in variants[pid]:
        for key, target in [('color',source_colors),('material',source_materials),('size',source_sizes)]:
            if variant.get(key): target.add(variant[key])
        source_values.update(norm(x) for x in (variant.get('color'),variant.get('material'),variant.get('size')) if x)
        source_values.update(norm(x) for x in all_json_strings(variant['attributes_parsed']))
    unsupported_claims=[]
    for label,allowed in [('Colors on record:',source_colors),('Materials on record:',source_materials)]:
        match=re.search(re.escape(label)+r'\s*(.+?)(?:\.(?=\s|$)|$)',desc,re.I)
        if match:
            claimed=[x.strip() for x in re.split(r',|\s+and\s+', match.group(1), flags=re.I) if x.strip()]
            for item in claimed:
                if norm(item) not in {norm(x) for x in allowed}:
                    unsupported_claims.append(f'{label[:-1]}={item}')
    for label in ['Available options include','Recorded capacities:']:
        match=re.search(re.escape(label)+r'\s*(.+?)(?:\.(?=\s|$)|$)',desc,re.I)
        if match:
            remainder=norm(match.group(1))
            for value in sorted(source_values,key=len,reverse=True):
                remainder=re.sub(re.escape(value),'',remainder,flags=re.I)
            remainder=re.sub(r'(?i)\b(?:and|or)\b|[\s,;:/()\-–]','',remainder)
            if remainder:
                unsupported_claims.append(f'{label}{match.group(1).strip()}')
    review.append({
        'product_id':pid,'product_name':product['name'],
        'department':departments[int(product['department_id'])],
        'source_brand':brand,
        'proposed_name_matches':norm(product['name']) in norm(desc),
        'proposed_brand_matches':not brand or norm(brand) in norm(desc),
        'referenced_activities_supported':not unsupported_activities,
        'unsupported_activity_mentions':' | '.join(unsupported_activities),
        'variant_values_supported':not unsupported_claims,
        'unsupported_variant_claims':' | '.join(unsupported_claims),
        'description_for_review':desc,
    })

with OUT.open('w',encoding='utf-8',newline='') as f:
    writer=csv.DictWriter(f,fieldnames=fields);writer.writeheader();writer.writerows(review)
name_ok=sum(r['proposed_name_matches'] for r in review)
brand_ok=sum(r['proposed_brand_matches'] for r in review)
activity_ok=sum(r['referenced_activities_supported'] for r in review)
attrs_ok=sum(r['variant_values_supported'] for r in review)
print(f'Overlay rows: {len(review)}; product names verified: {name_ok}/203; brand mentions supported: {brand_ok}/203; activity mentions supported: {activity_ok}/203; explicit variant claims supported: {attrs_ok}/203.')
if any(not r['proposed_name_matches'] or not r['proposed_brand_matches'] or not r['referenced_activities_supported'] or not r['variant_values_supported'] for r in review):
    print('REVIEW REQUIRED: inspect rows with any false support flag before applying descriptions.')
else:
    print('All mechanically checkable claims align with source records. Owner review remains required; this overlay was not applied.')
print(OUT)




