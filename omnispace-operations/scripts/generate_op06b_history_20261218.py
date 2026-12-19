#!/usr/bin/env python3
"""Deterministically generate the OP-05 synthetic ProGear history import package."""
from __future__ import annotations
import csv, hashlib, json, math, random, re, calendar, os
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('OP06B_OUTPUT_DIR', ROOT/'supabase/initialization/op06b-20261218/generated'))
OUT.mkdir(parents=True, exist_ok=True)
MASTER=ROOT/'supabase/initialization/master-data-20261217'
SEED=20261218; START=date(2023,12,1); END=date(2026,11,30); D=Decimal
CENT=D('0.01')
def money(x): return D(x).quantize(CENT,rounding=ROUND_HALF_UP)
def hnum(*parts): return int(hashlib.sha256('|'.join(map(str,parts)).encode()).hexdigest()[:12],16)
def readcsv(path):
    with path.open(encoding='utf-8-sig',newline='') as f: return list(csv.DictReader(f))
def wr(name,fields,rows):
    with (OUT/f'{name}.csv').open('w',encoding='utf-8',newline='') as f:
        w=csv.DictWriter(f,fieldnames=fields,extrasaction='ignore'); w.writeheader(); w.writerows(rows)
def dtstr(v): return v.strftime('%Y-%m-%d %H:%M:%S+08')
def daystr(v): return v.isoformat()

# Read frozen roster only as source data; this generator never edits it.
seed=(ROOT/'supabase/progear_approved_staff_roster_seed.sql').read_text(encoding='utf-8')
m=re.search(r'FROM\s*\(VALUES(.*?)\)\s+AS\s+employee\(',seed,re.I|re.S)
pat=re.compile(r"\(\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*(NULL::text|'([^']*)')\s*,\s*DATE\s*'([^']+)'\s*,\s*(NULL::date|DATE\s*'([^']+)')\s*,\s*(true|false)\s*\)",re.I)
staff=[]
for x in pat.finditer(m.group(1)):
    name,email,role,title,_,loc,start,_,end,active=x.groups()
    staff.append({'name':name,'email':email,'role':role,'title':title,'location':loc or '', 'start':date.fromisoformat(start),'end':date.fromisoformat(end) if end else None,'active':active.lower()=='true'})
assert len(staff)==16 and sum(x['active'] for x in staff)==11
def eligible(day,role,title=None,loc=None):
    return [x for x in staff if x['role']==role and (title is None or x['title']==title) and (loc is None or x['location']==loc) and x['start']<=day and (x['end'] is None or x['end']>=day)]
def actor(day,role,title=None,loc=None,rng=None):
    a=eligible(day,role,title,loc)
    if not a: raise RuntimeError(f'No eligible actor {role}/{title}/{loc} on {day}')
    return (rng or random).choice(a)['email']

products={int(x['id']):x for x in readcsv(MASTER/'products.csv')}
depts={int(x['id']):x['name'] for x in readcsv(MASTER/'departments.csv')}
variants=[]
for x in readcsv(MASTER/'product_variants.csv'):
    p=products[int(x['product_id'])]
    variants.append({'id':int(x['id']),'sku':x['sku'],'product_id':int(x['product_id']),'product':p['name'],'dept':depts[int(p['department_id'])],'price':money(x['price']),'available':START,'end':None,'extension':False})
extensions=[
 ('Flex Resistance Loop Set','Fitness & Training','hist-flex-loop-set','2023-12-01','2024-09-30',[('PG-HIST-EXT-001-LIGHT','Light','650.00'),('PG-HIST-EXT-001-HEAVY','Heavy','850.00')]),
 ('Training Cone Kit','Sports Equipment','hist-training-cone-kit','2024-03-01','2025-02-28',[('PG-HIST-EXT-002-12','12 cones','720.00'),('PG-HIST-EXT-002-24','24 cones','1180.00')]),
 ('Court Trainer Alpha','Sports Footwear','hist-court-trainer-alpha','2024-06-01','2025-08-31',[('PG-HIST-EXT-003-7','US 7','2450.00'),('PG-HIST-EXT-003-9','US 9','2450.00')]),
 ('Rally Carry Duffel','Sports Bags & Accessories','hist-rally-carry-duffel','2023-12-01','2024-06-30',[('PG-HIST-EXT-004-30','30 L','1350.00'),('PG-HIST-EXT-004-45','45 L','1680.00')]),
 ('Trail Lantern A','Camping & Outdoor Gear','hist-trail-lantern-a','2024-04-01','2025-12-31',[('PG-HIST-EXT-005-300','300 lm','980.00'),('PG-HIST-EXT-005-500','500 lm','1380.00')]),
 ('Youth Training Guard Set','Protective Gear','hist-youth-guard-set','2025-01-01','2026-06-30',[('PG-HIST-EXT-006-S','Small','1120.00'),('PG-HIST-EXT-006-M','Medium','1280.00')]),
 ('Academy Jersey 2025','Sports Apparel','hist-academy-jersey-2025','2025-03-01','2026-11-30',[('PG-HIST-EXT-007-S','Small','890.00'),('PG-HIST-EXT-007-L','Large','890.00')]),
 ('Indoor Training Ball Kit','Balls & Games Accessories','hist-indoor-ball-kit','2023-12-01','2026-03-31',[('PG-HIST-EXT-008-1','Size 1','620.00'),('PG-HIST-EXT-008-3','Size 3','820.00')]),]
ext_id=max(products)+1
next_extension_variant_id=max(v['id'] for v in variants)+1
for i,(name,dept,slug,from_,to,vs) in enumerate(extensions,1):
    did=next(k for k,v in depts.items() if v==dept); pid=ext_id+i-1
    products[pid]={'id':str(pid),'department_id':str(did),'brand_id':'','name':name,'slug':slug,'description':'Synthetic historical discontinued catalog extension.','image_url':'','is_active':'false'}
    for sku,label,price in vs:
        variants.append({'id':next_extension_variant_id,'sku':sku,'product_id':pid,'product':name,'dept':dept,'price':money(price),'available':date.fromisoformat(from_),'end':date.fromisoformat(to),'extension':True})
        next_extension_variant_id+=1
variant_by_sku={v['sku']:v for v in variants}

profiles={'Sports Equipment':'Pro Athletics Trading','Sports Apparel':'Team Sports Merchandising','Sports Footwear':'Global Sports Distribution','Fitness & Training':'Fitness Gear Wholesale','Balls & Games Accessories':'Team Sports Merchandising','Protective Gear':'Pro Athletics Trading','Sports Bags & Accessories':'Global Sports Distribution','Camping & Outdoor Gear':'Outdoor Adventure Supplies'}
def supplier_for(v): return 'Court & Racket Supplies' if 'Racket' in v['product'] else profiles.get(v['dept'],'Global Sports Distribution')
rng=random.Random(SEED)
first=['Amihan','Bayani','Celine','Dario','Elisa','Franco','Gina','Hector','Inez','Jomar','Kara','Luis','Mika','Nico','Olive','Paolo','Queenie','Ramon','Sela','Tomas']
last=['Aguilar','Bautista','Castillo','Domingo','Enriquez','Flores','Garcia','Hernandez','Ibarra','Javier','Lazaro','Mendoza','Navarro','Ocampo','Pascual','Reyes','Santos','Tan','Uy','Villanueva']
customers=[{'full_name':f'{first[i*7%len(first)]} {last[i*11%len(last)]}','email':f'history.customer{i+1:03d}@progear.example','phone':'','address':''} for i in range(80)]
customer_emails=[x['email'] for x in customers]
season={1:1.08,2:.92,3:.94,4:.90,5:.97,6:1,7:1.02,8:.98,9:.96,10:1.02,11:1.12,12:1.22}
month_starts=[]; y,mo=2023,12
while (y,mo)<=(2026,11):
    month_starts.append(date(y,mo,1)); mo=mo+1 if mo<12 else 1; y=y if mo>1 else y+1
orders=[]; lines=[]; monthly_order_count={}; seq=defaultdict(int)
for ms in month_starts:
    nd=calendar.monthrange(ms.year,ms.month)[1]; total=round(1000*season[ms.month]*rng.uniform(.88,1.12)); monthly_order_count[ms.strftime('%Y-%m')]=total
    days=[ms+timedelta(days=n) for n in range(nd)]
    weights=[(1.20 if x.weekday()>=5 else (.92 if x.weekday()==0 else 1.0))*rng.uniform(.78,1.24) for x in days]
    raw=[total*w/sum(weights) for w in weights]; counts=[math.floor(z) for z in raw]
    for j in sorted(range(nd),key=lambda j:(-(raw[j]-counts[j]),hnum(SEED,days[j])))[:total-sum(counts)]: counts[j]+=1
    for day,count in zip(days,counts):
      for _ in range(count):
        seq[day]+=1; order_no=f'PG-OPS-SALE-{day:%Y%m%d}-{seq[day]:04d}'
        online=rng.random()<.35; channel='Online' if online else 'Walk-in'
        fulfillment=(('Delivery' if rng.random()<.70 else 'Click & Collect') if online else '')
        method=(rng.choices(['Cash','Card','E-wallet','QR Payment','Other'],[.45,.16,.16,.15,.08])[0] if not online else rng.choices(['Card','E-wallet','QR Payment','Bank Transfer','COD','Over-the-Counter'],[.24,.26,.20,.10,.15,.05])[0])
        cancelled=rng.random()<.045; pay_status=('Expired' if rng.random()<.38 else 'Failed') if cancelled else 'Successful'
        yearfactor={2023:D('.89'),2024:D('.92'),2025:D('.96'),2026:D('1.00')}[day.year]
        event=datetime.combine(day,time(rng.randint(9,20),rng.randrange(60)))+timedelta(minutes=rng.randrange(10));
        if day==END and event.hour>17: event-=timedelta(hours=event.hour-17)
        eventstr=event.strftime('%Y-%m-%d %H:%M:%S')+'+08'
        customer=(rng.choice(customer_emails) if online or rng.random()<.78 else '')
        created_by=actor(day,'Sales Staff','Sales Staff','MAIN-STORE',rng) if not online else ''
        nlines=rng.choices([1,2,3],[.49,.37,.14])[0]
        avail=[v for v in variants if v['available']<=day and (v['end'] is None or day<=v['end'])]
        pool=[v for v in avail if not v['extension']]
        if rng.random()<.025:
            ext=[v for v in avail if v['extension']]
            if ext: pool=ext+pool[:max(1,len(ext)//2)]
        chosen=rng.sample(pool,min(nlines,len(pool))); promo=online and rng.random()<.13; dr=D(rng.choice(['.03','.05','.08'])) if promo else D(0)
        ol=[]; gross=D(0); disc=D(0)
        for li,v in enumerate(chosen,1):
            qty=rng.choices([1,2,3],[.77,.21,.02])[0]; price=money(v['price']*yearfactor*D(str(rng.uniform(.97,1.03)))); sub=money(price*qty); gross+=sub
            ol.append({'order_number':order_no,'line_no':li,'variant_id':v['id'],'sku':v['sku'],'quantity':qty,'unit_price':str(price),'subtotal':str(sub),'discount_amount':'0.00','business_date':daystr(day),'created_at':eventstr,'department':v['dept']})
        # Match create_online_order: calculate one order-wide percentage, truncate
        # proportional line allocations, and assign the rounding remainder to the
        # greatest eligible variant id. The POS RPC accepts no discount argument.
        if promo:
            disc=money(gross*dr)
            ordered_lines=sorted(ol,key=lambda row:row['variant_id'])
            allocated=D('0.00')
            for row in ordered_lines[:-1]:
                amount=(disc*D(row['subtotal'])/gross).quantize(CENT,rounding=ROUND_DOWN)
                row['discount_amount']=str(amount); allocated+=amount
            ordered_lines[-1]['discount_amount']=str(disc-allocated)
        fee=D('100') if online and fulfillment=='Delivery' else D(0)
        tax=money((gross-disc+fee)*D('.12'))
        totalamt=money(gross-disc+fee+tax)
        code=f'PG-OPS-HIST-{int(dr*100):02d}' if disc>0 else ''
        orders.append({'order_number':order_no,'order_date':eventstr,'status':'Cancelled' if cancelled else 'Completed','payment_method':method,'payment_status':'Unpaid' if cancelled else 'Paid','subtotal':str(money(gross)),'discount':str(money(disc)),'total_amount':str(totalamt),'notes':'','sales_channel':channel,'fulfillment_method':fulfillment,'shipping_address':'Synthetic delivery address (not routable)' if fulfillment=='Delivery' else '', 'delivery_fee':str(fee),'tax_rate':'0.1200','tax_amount':str(tax),'customer_email':customer,'created_by_email':created_by,'business_date':daystr(day),'created_at':eventstr,'gross':str(money(gross)),'net':str(money(gross-disc)),'order_line_count':len(ol),'discount_code':code})
        for line in ol:
            line.update(channel=channel,payment_method=method,order_status='Cancelled' if cancelled else 'Completed',customer_email=customer,created_by_email=created_by,fulfillment_method=fulfillment,delivery_fee=str(fee),order_total=str(totalamt),order_tax=str(tax))
        lines.extend(ol)

orders_by_no={o['order_number']:o for o in orders}; by_order=defaultdict(list)
for line in lines: by_order[line['order_number']].append(line)
payments=[]; fulfillments=[]; fulfillment_history=[]; cancellations=[]; reservations=[]
for o in orders:
    day=date.fromisoformat(o['business_date']); event=datetime.fromisoformat(o['order_date']); method=o['payment_method']; amount=D(o['total_amount'])
    ok=o['status']=='Completed'; payment_delay=rng.randint(2,18) if ok else 0; paid_at=(event if o['sales_channel']=='Walk-in' else event+timedelta(minutes=payment_delay)) if ok else None
    paystate='Successful' if ok else ('Expired' if rng.random()<.38 else 'Failed')
    payments.append({'order_number':o['order_number'],'payment_method':method,'provider':{'Cash':'In-store','COD':'Cash on Delivery'}.get(method,'Simulated Payment'),'amount':str(amount),'status':paystate,'reference_number':'PG-OPS-PAY-'+o['order_number'][-13:],'expires_at':dtstr(event+timedelta(minutes=30)) if not ok else '', 'paid_at':dtstr(paid_at) if paid_at else '', 'recorded_by_email':o['created_by_email'],'created_at':o['order_date']})
    if o['sales_channel']!='Online': continue
    if ok:
        accepted=event+timedelta(minutes=15); ready=event+timedelta(hours=2); pickup=o['fulfillment_method']=='Click & Collect'; completed=ready+timedelta(hours=3)
        eligible_workers=[x for x in staff if x['role']=='Inventory Staff' and x['title']=='Store Inventory Staff' and x['location']=='MAIN-STORE' and x['start']<=event.date() and (x['end'] is None or x['end']>=completed.date())]
        if not eligible_workers: raise RuntimeError(f'No store inventory employee eligible for full fulfillment window of {o["order_number"]}')
        worker=rng.choice(eligible_workers)['email']
        fulfillments.append({'order_number':o['order_number'],'method':o['fulfillment_method'],'status':'Completed','tracking_number':'PG-OPS-TRK-'+o['order_number'][-13:] if not pickup else '', 'assigned_at':dtstr(event),'accepted_at':dtstr(accepted),'ready_at':dtstr(ready),'shipped_at':dtstr(ready+timedelta(hours=1)) if not pickup else '', 'completed_at':dtstr(completed),'accepted_by_email':worker,'prepared_by_email':worker,'completed_by_email':worker,'location_code':'MAIN-STORE'})
        evs=[('Created',event),('Location Assigned',event+timedelta(minutes=1)),('Store Accepted',accepted),('Preparation Started',accepted+timedelta(minutes=10)),(('Ready for Pickup' if pickup else 'Shipped'),ready),('Completed',completed)]
        for ev,at in evs: fulfillment_history.append({'order_number':o['order_number'],'event_type':ev,'created_at':dtstr(at),'performed_by_email':worker,'previous_location_code':'','new_location_code':'MAIN-STORE','previous_status':'','new_status':ev,'notes':'Synthetic historical workflow event'})
    else:
        worker=actor(day,'Manager','Store Manager','MAIN-STORE',rng)
        cancellations.append({'order_number':o['order_number'],'customer_email':o['customer_email'],'reason':'Payment attempt failed or expired; order closed','status':'Completed','processed_by_email':worker,'requested_at':o['order_date'],'processed_at':dtstr(event+timedelta(minutes=35)),'notes':'No payment was captured.'})
        for li in by_order[o['order_number']]: reservations.append({'order_number':o['order_number'],'line_no':li['line_no'],'sku':li['sku'],'quantity':li['quantity'],'location_code':'MAIN-STORE','status':'Released','created_at':o['order_date'],'expires_at':dtstr(event+timedelta(minutes=30)),'released_at':dtstr(event+timedelta(minutes=35))})

returns=[]; return_cost_links=[]
for o in orders:
    if o['status']!='Completed' or date.fromisoformat(o['business_date'])>date(2026,10,31) or rng.random()>=.008: continue
    line=rng.choice(by_order[o['order_number']]); day=date.fromisoformat(o['business_date']); retday=day+timedelta(days=rng.randint(1,min(30,(END-day).days)))
    retat=datetime.combine(retday,time(rng.randint(10,18),rng.randrange(60))); retno='PG-OPS-RET-'+o['order_number'][-13:]
    restock=rng.random()<.68; grade='A' if restock else 'C'; reason='Changed Mind' if restock else 'Defective'
    amount=money((D(line['subtotal'])-D(line['discount_amount']))/D(line['quantity']))
    manager=actor(retday,'Manager','Store Manager','MAIN-STORE',rng); receiver=actor(retday,'Inventory Staff','Store Inventory Staff','MAIN-STORE',rng)
    refund_method=o['payment_method'] if o['payment_method'] in ['Cash','Card','E-wallet','Bank Transfer','QR Payment','Over-the-Counter','Other'] else 'Cash'
    returns.append({'return_number':retno,'order_number':o['order_number'],'return_date':dtstr(retat),'reason':reason,'refund_amount':str(amount),'status':'Completed','approved_at':dtstr(retat+timedelta(hours=1)),'return_reason':reason,'created_at':dtstr(retat),'sale_line_no':line['line_no'],'quantity':1,'condition':grade,'restock':restock,'restock_location_code':'MAIN-STORE' if restock else '', 'disposition_processed_at':dtstr(retat+timedelta(hours=3)),'disposition_processed_by_email':manager,'receipt_number':'PG-OPS-RR-'+o['order_number'][-13:],'return_channel':'In-Store Drop-Off','received_by_email':receiver,'received_at':dtstr(retat+timedelta(hours=1,minutes=10)),'receipt_status':'Completed','status':'Completed','received_condition':grade,'quantity_received':1,'inspected_by_email':receiver,'inspection_grade':grade,'grade':grade,'inspected_at':dtstr(retat+timedelta(hours=1,minutes=20)),'violates_return_conditions':'false','responsibility':'Change of Mind' if restock else 'Manufacturing Defect','return_eligibility':'Eligible','findings':'Synthetic historical return inspection; disposition recorded.','disposition_type':'Sellable' if restock else 'Write-Off','destination_location_code':'MAIN-STORE' if restock else '', 'disposition_reason':'Synthetic historical return disposition.','processed_at':dtstr(retat+timedelta(hours=3)),'processed_by_email':manager,'refund_method':refund_method,'payment_reference':'PG-OPS-RFD-'+o['order_number'][-13:],'processed_by_email':manager,'line_no':line['line_no'],'sku':line['sku']})

# FIFO simulation and dated purchasing/transfer events.
purchases=[]; purchase_items=[]; receipts=[]; receipt_items=[]; layers=[]; transfers=[]; sale_cost=[]; damage=[]
warehouse=defaultdict(list); store=defaultdict(list); whqty=defaultdict(int); stqty=defaultdict(int)
allocations={}
by_month=defaultdict(list)
for o in orders: by_month[o['business_date'][:7]].append(o)
for mi,ms in enumerate(month_starts):
    month=ms.strftime('%Y-%m'); endmonth=(ms.replace(day=28)+timedelta(days=4)).replace(day=1)-timedelta(days=1)
    completed=[o for o in by_month[month] if o['status']=='Completed']; demand=defaultdict(int)
    for o in by_month[month]:
        if o['status']=='Completed' or (o['status']=='Cancelled' and o['sales_channel']=='Online'):
            for li in by_order[o['order_number']]: demand[li['sku']]+=int(li['quantity'])
    active=[v for v in variants if v['available']<=endmonth and (v['end'] is None or v['end']>=ms)]
    po_groups=defaultdict(list)
    for v in active:
        sku=v['sku']; d=demand[sku]; target=0 if hnum(SEED,sku,month,'wh')%9==0 else 2+(hnum(SEED,sku,month,'safety')%14)
        if v['end'] is not None and endmonth>v['end']: target=0
        closing=1+(hnum(SEED,sku,'closing-qty')%6) if mi==len(month_starts)-1 and hnum(SEED,sku,'closing-store')%5==0 and (v['end'] is None or v['end']>=END) else 0
        transfer=max(0,d+closing-stqty[sku]); qty=max(0,transfer+target-whqty[sku])
        if qty: po_groups[supplier_for(v)].append((v,qty))
    for supplier,items in sorted(po_groups.items()):
        pon=f'PG-OPS-PO-{ms:%Y%m}-{hashlib.md5(supplier.encode()).hexdigest()[:4]}'; grn='PG-OPS-GRN-'+pon[-9:]
        creator=actor(ms,'Manager','Warehouse Manager','CENTRAL-WH',rng) if eligible(ms,'Manager','Warehouse Manager','CENTRAL-WH') else actor(ms,'Inventory Staff','Warehouse Inventory Staff','CENTRAL-WH',rng)
        receiver=actor(ms,'Inventory Staff','Warehouse Inventory Staff','CENTRAL-WH',rng); partial=mi in [5,11,17,23,29,35]
        purchases.append({'purchase_number':pon,'supplier_name':supplier,'purchase_date':daystr(ms),'status':'Partially Received' if partial else 'Received','notes':'Seasonal synthetic replenishment; acquisition costs documented.','created_at':dtstr(datetime.combine(ms,time(0,30))),'created_by_email':creator})
        receipts.append({'purchase_number':pon,'location_code':'CENTRAL-WH','receipt_number':grn,'received_by_email':receiver,'received_at':dtstr(datetime.combine(ms,time(1))),'notes':'Synthetic historical receipt; selected PO lines may remain partially received.'})
        for item_index,(v,qty) in enumerate(sorted(items,key=lambda z:z[0]['sku'])):
            yf={2023:D('.89'),2024:D('.92'),2025:D('.96'),2026:D('1.00')}[ms.year]; cost=money(v['price']*yf*(D('.42')+D(hnum(SEED,v['sku'],month,'cost')%1600)/D(10000)))
            ordered=qty+(1 if partial and item_index==0 else 0)
            row={'purchase_number':pon,'sku':v['sku'],'quantity':ordered,'received_quantity':qty,'unit_cost':str(cost),'receipt_number':grn,'quantity_received':qty,'created_at':dtstr(datetime.combine(ms,time(1)))}
            purchase_items.append(row); receipt_items.append(row.copy())
            layer={'layer_key':f'W:{month}:{v["sku"]}','source_layer_key':'','receipt_number':grn,'sku':v['sku'],'location_code':'CENTRAL-WH','quantity_received':qty,'quantity_remaining':qty,'unit_cost':str(cost),'received_at':dtstr(datetime.combine(ms,time(1)))}
            layers.append(layer); warehouse[v['sku']].append(layer); whqty[v['sku']]+=qty
    # Transfer expected completed demand before the month's sales.
    for v in active:
        sku=v['sku']; d=demand[sku]
        closing=1+(hnum(SEED,sku,'closing-qty')%6) if mi==len(month_starts)-1 and hnum(SEED,sku,'closing-store')%5==0 and (v['end'] is None or v['end']>=END) else 0
        remaining=max(0,d+closing-stqty[sku]); part=0
        while remaining:
            src=next((l for l in warehouse[sku] if int(l['quantity_remaining'])>0),None)
            if src is None: raise RuntimeError(f'Warehouse short at {month} for {sku}')
            take=min(remaining,int(src['quantity_remaining'])); src['quantity_remaining']=int(src['quantity_remaining'])-take; part+=1
            ref=f'PG-OPS-TRF-{ms:%Y%m}-{hashlib.md5(sku.encode()).hexdigest()[:5]}-{part:02d}'
            key=f'T:{month}:{sku}:{part:02d}:{src["layer_key"][-10:]}'
            dst={'layer_key':key,'source_layer_key':src['layer_key'],'receipt_number':'','sku':sku,'location_code':'MAIN-STORE','quantity_received':take,'quantity_remaining':take,'unit_cost':src['unit_cost'],'received_at':dtstr(datetime.combine(ms,time(2)))}
            layers.append(dst); store[sku].append(dst); whqty[sku]-=take; stqty[sku]+=take; remaining-=take
            transfers.append({'transfer_ref':ref,'sku':sku,'quantity':take,'source_layer_key':src['layer_key'],'destination_layer_key':key,'created_at':dtstr(datetime.combine(ms,time(2))),'source_location_code':'CENTRAL-WH','destination_location_code':'MAIN-STORE','performed_by_email':actor(ms,'Inventory Staff','Warehouse Inventory Staff','CENTRAL-WH',rng)})
    # Interleave sales and returns in business-time order.
    events=[]
    for o in completed:
        for li in by_order[o['order_number']]: events.append((datetime.fromisoformat(o['order_date']),0,o,li,None))
    for r in returns:
        if r['return_date'][:7]==month:
            o=orders_by_no[r['order_number']]; li=next(x for x in by_order[o['order_number']] if x['line_no']==r['sale_line_no']); events.append((datetime.fromisoformat(r['return_date']),1,o,li,r))
    events.sort(key=lambda x:(x[0],x[1],x[2]['order_number'],x[3]['line_no']))
    for at,kind,o,li,r in events:
        sku=li['sku']
        if kind==0:
            rem=int(li['quantity']); alloc=[]
            while rem:
                src=next((l for l in store[sku] if int(l['quantity_remaining'])>0),None)
                if src is None: raise RuntimeError(f'Store FIFO short at {o["order_number"]}/{sku}')
                take=min(rem,int(src['quantity_remaining'])); src['quantity_remaining']=int(src['quantity_remaining'])-take; stqty[sku]-=take; rem-=take
                sale_cost.append({'order_number':o['order_number'],'line_no':li['line_no'],'layer_key':src['layer_key'],'quantity':take,'unit_cost':src['unit_cost']}); alloc.append((src['layer_key'],take,src['unit_cost']))
            allocations[(o['order_number'],li['line_no'])]=alloc
        elif r['restock']:
            source,_,cost=allocations[(o['order_number'],li['line_no'])][0]; key=f'R:{r["return_number"]}:{source[-14:]}'
            layer={'layer_key':key,'source_layer_key':source,'receipt_number':'','sku':sku,'location_code':'MAIN-STORE','quantity_received':1,'quantity_remaining':1,'unit_cost':cost,'received_at':r['return_date']}
            layers.append(layer); store[sku].append(layer); stqty[sku]+=1
            return_cost_links.append({'return_number':r['return_number'],'line_no':li['line_no'],'source_layer_key':source,'restored_layer_key':key,'quantity':1,'unit_cost':cost})

# Discontinued extension stock is written off at the end of its business life.
for v in variants:
    if v['end'] is None: continue
    sku=v['sku']; when=datetime.combine(v['end'],time(23,59,59))
    for loc,stack,balances in [('CENTRAL-WH',warehouse[sku],whqty),('MAIN-STORE',store[sku],stqty)]:
        qty=sum(int(l['quantity_remaining']) for l in stack)
        if qty:
            for layer in stack: layer['quantity_remaining']=0
            damage.append({'sku':sku,'quantity':qty,'location_code':loc,'created_at':dtstr(when),'notes':'Synthetic lifecycle write-off after product discontinuation.'}); balances[sku]-=qty

# Historical order-wide codes make online discounts traceable to the same
# code/redemption model used by create_online_order. POS discounts are zero.
discount_codes=[{'code':f'PG-OPS-HIST-{pct:02d}','name':f'Historical online promotion {pct}%','description':'Retained for synthetic historical redemption provenance; expired before the current date.','discount_type':'Percentage','discount_value':str(pct),'max_discount_amount':'','min_purchase_amount':'0.00','scope':'Order-wide','starts_at':'2023-12-01 00:00:00+08','expires_at':'2026-12-01 00:00:00+08','total_usage_limit':'','per_customer_usage_limit':'','is_active':'false'} for pct in (3,5,8)]
payment_by_order={p['order_number']:p for p in payments}
discount_redemptions=[]
for o in orders:
    if not o['discount_code']:
        continue
    payment=payment_by_order[o['order_number']]
    is_redeemed=payment['status']=='Successful'
    expires_at=payment['expires_at'] or dtstr(datetime.fromisoformat(o['order_date'])+timedelta(hours=24))
    discount_redemptions.append({'order_number':o['order_number'],'customer_email':o['customer_email'],'code':o['discount_code'],'status':'Redeemed' if is_redeemed else 'Released','reserved_at':o['order_date'],'redeemed_at':payment['paid_at'] if is_redeemed else '', 'released_at':'' if is_redeemed else expires_at,'expires_at':expires_at})

OUT.mkdir(parents=True,exist_ok=True)
wr('customers',['full_name','email','phone','address'],customers)
wr('orders',['order_number','order_date','status','payment_method','payment_status','subtotal','discount','total_amount','notes','sales_channel','fulfillment_method','shipping_address','delivery_fee','tax_rate','tax_amount','customer_email','created_by_email','created_at','business_date','gross','net','order_line_count','discount_code'],orders)
wr('sale_items',['order_number','line_no','sku','quantity','unit_price','subtotal','discount_amount','business_date','created_at','department'],lines)
wr('discount_codes',['code','name','description','discount_type','discount_value','max_discount_amount','min_purchase_amount','scope','starts_at','expires_at','total_usage_limit','per_customer_usage_limit','is_active'],discount_codes)
wr('discount_redemptions',['order_number','customer_email','code','status','reserved_at','redeemed_at','released_at','expires_at'],discount_redemptions)
wr('purchases',['purchase_number','supplier_name','purchase_date','status','notes','created_at','created_by_email'],purchases)
wr('purchase_items',['purchase_number','sku','quantity','received_quantity','unit_cost'],purchase_items)
wr('receipts',['purchase_number','location_code','receipt_number','received_by_email','received_at','notes'],receipts)
wr('receipt_items',['receipt_number','purchase_number','sku','quantity_received','unit_cost','created_at'],receipt_items)
wr('cost_layers',['layer_key','source_layer_key','receipt_number','sku','location_code','quantity_received','quantity_remaining','unit_cost','received_at'],layers)
wr('transfers',['transfer_ref','sku','quantity','source_layer_key','destination_layer_key','created_at','source_location_code','destination_location_code','performed_by_email'],transfers)
wr('sale_cost_allocations',['order_number','line_no','layer_key','quantity','unit_cost'],sale_cost)
wr('payments',['order_number','payment_method','provider','amount','status','reference_number','expires_at','paid_at','recorded_by_email','created_at'],payments)
wr('fulfillments',['order_number','method','status','tracking_number','assigned_at','accepted_at','ready_at','shipped_at','completed_at','accepted_by_email','prepared_by_email','completed_by_email','location_code'],fulfillments)
wr('fulfillment_history',['order_number','event_type','created_at','performed_by_email','previous_location_code','new_location_code','previous_status','new_status','notes'],fulfillment_history)
wr('cancellations',['order_number','customer_email','reason','status','processed_by_email','requested_at','processed_at','notes'],cancellations)
wr('reservations',['order_number','line_no','sku','quantity','location_code','status','created_at','expires_at','released_at'],reservations)
wr('returns',['return_number','order_number','return_date','reason','refund_amount','status','approved_at','return_reason','created_at'],returns)
wr('return_items',['return_number','order_number','line_no','quantity','condition','restock','restock_location_code','disposition_processed_at','disposition_processed_by_email'],returns)
wr('return_receipts',['return_number','receipt_number','return_channel','tracking_number','received_by_email','received_at','status','notes'],returns)
wr('return_receipt_items',['receipt_number','return_number','quantity_received','received_condition'],returns)
wr('return_inspections',['receipt_number','return_number','grade','responsibility','return_eligibility','findings','inspected_by_email','inspected_at','violates_return_conditions'],returns)
wr('return_dispositions',['receipt_number','return_number','disposition_type','destination_location_code','reason','processed_by_email','processed_at'],returns)
wr('return_disposition_ledger',['return_number','sku','location_code','quantity','inventory_condition','movement_type','notes','recorded_by_email','created_at'],[{'return_number':r['return_number'],'sku':r['sku'],'location_code':'MAIN-STORE','quantity':1,'inventory_condition':'Sellable' if r['restock'] else 'Written Off','movement_type':'Return Restock' if r['restock'] else 'Write-Off','notes':'Synthetic historical return disposition.','recorded_by_email':r['disposition_processed_by_email'],'created_at':r['disposition_processed_at']} for r in returns])
wr('refunds',['return_number','order_number','amount','refund_method','reference_number','status','processed_by_email','processed_at','notes'],[{'return_number':r['return_number'],'order_number':r['order_number'],'amount':r['refund_amount'],'refund_method':r['refund_method'],'reference_number':r['payment_reference'],'status':'Successful','processed_by_email':r['processed_by_email'],'processed_at':dtstr(datetime.fromisoformat(r['return_date'])+timedelta(hours=2)),'notes':'Synthetic item subtotal refund; tax is not refunded.'} for r in returns])
wr('return_restorations',['return_number','line_no','source_layer_key','restored_layer_key','quantity','unit_cost'],return_cost_links)
wr('damage',['sku','quantity','location_code','created_at','notes'],damage)

layer_sum=defaultdict(int)
for l in layers: layer_sum[(l['sku'],l['location_code'])]+=int(l['quantity_remaining'])
summary={'random_seed':SEED,'period_start':daystr(START),'period_end':daystr(END),'months':len(month_starts),'monthly_order_counts':monthly_order_count,'orders':len(orders),'completed_sales':sum(o['status']=='Completed' for o in orders),'cancelled_orders':sum(o['status']=='Cancelled' for o in orders),'sale_items':len(lines),'customers':len(customers),'purchases':len(purchases),'purchase_items':len(purchase_items),'receipts':len(receipts),'receipt_items':len(receipt_items),'transfers':len(transfers),'fifo_layers':len(layers),'sale_cost_allocations':len(sale_cost),'returns':len(returns),'restock_returns':sum(r['restock'] for r in returns),'writeoff_returns':sum(not r['restock'] for r in returns),'successful_payments':sum(p['status']=='Successful' for p in payments),'failed_or_expired_payments':sum(p['status']!='Successful' for p in payments),'fulfillments':len(fulfillments),'fulfillment_history':len(fulfillment_history),'cancellations':len(cancellations),'released_reservations':len(reservations),'lifecycle_disposals':len(damage),'ending_stock_by_location':{'CENTRAL-WH':sum(whqty.values()),'MAIN-STORE':sum(stqty.values())},'ending_stock_total':sum(whqty.values())+sum(stqty.values()),'ending_inventory_value':str(money(sum(D(l['unit_cost'])*int(l['quantity_remaining']) for l in layers))),'cogs':str(money(sum(D(x['unit_cost'])*int(x['quantity']) for x in sale_cost))),'gross_sales':str(money(sum(D(o['gross']) for o in orders if o['status']=='Completed'))),'discounts':str(money(sum(D(o['discount']) for o in orders if o['status']=='Completed'))),'net_merchandise_sales':str(money(sum(D(o['net']) for o in orders if o['status']=='Completed'))),'tax':str(money(sum(D(o['tax_amount']) for o in orders if o['status']=='Completed'))),'delivery_fees':str(money(sum(D(o['delivery_fee']) for o in orders if o['status']=='Completed'))),'refunds':str(money(sum(D(r['refund_amount']) for r in returns)))}
order_cost=defaultdict(lambda:D(0))
for a in sale_cost: order_cost[a['order_number']]+=D(a['unit_cost'])*int(a['quantity'])
restock_cost_by_order=defaultdict(lambda:D(0))
for a in return_cost_links:
    ret=next(r for r in returns if r['return_number']==a['return_number']); restock_cost_by_order[ret['order_number']]+=D(a['unit_cost'])*int(a['quantity'])
completed_by_no={o['order_number']:o for o in orders if o['status']=='Completed'}
monthly=defaultdict(lambda:defaultdict(lambda:D(0))); annual=defaultdict(lambda:defaultdict(lambda:D(0))); channels=defaultdict(lambda:defaultdict(lambda:D(0))); departments=defaultdict(lambda:defaultdict(lambda:D(0)))
for no,o in completed_by_no.items():
    ym=o['business_date'][:7]; yr=o['business_date'][:4]; ch=o['sales_channel']
    vals={'orders':1,'gross_sales':D(o['gross']),'discounts':D(o['discount']),'net_sales':D(o['net']),'tax':D(o['tax_amount']),'delivery_fees':D(o['delivery_fee']),'successful_payments':D(o['total_amount']),'refunds':D(0),'cogs':order_cost[no],'restock_cost':restock_cost_by_order[no]}
    for key,val in vals.items(): monthly[ym][key]+=val; annual[yr][key]+=val; channels[ch][key]+=val
for r in returns:
    o=orders_by_no[r['order_number']]
    monthly[o['business_date'][:7]]['refunds']+=D(r['refund_amount']); annual[o['business_date'][:4]]['refunds']+=D(r['refund_amount']); channels[o['sales_channel']]['refunds']+=D(r['refund_amount'])
for li in lines:
    o=orders_by_no[li['order_number']]
    if o['status']!='Completed':continue
    dept=li['department']; bucket=departments[dept]
    bucket['units']+=int(li['quantity']);bucket['gross_sales']+=D(li['subtotal']);bucket['discounts']+=D(li['discount_amount'])
for group,rows in [('monthly_financial_summary.csv',monthly),('annual_financial_summary.csv',annual),('channel_summary.csv',channels)]:
    keys=['orders','gross_sales','discounts','net_sales','tax','delivery_fees','successful_payments','refunds','cogs','restock_cost']
    with (OUT/group).open('w',encoding='utf-8',newline='') as f:
        w=csv.writer(f); w.writerow(['period_or_channel']+keys+['net_cogs','gross_profit'])
        for name,vals in sorted(rows.items()):
            netc=vals['cogs']-vals['restock_cost'];profit=vals['net_sales']-vals['refunds']-netc
            w.writerow([name]+[str(vals[k].quantize(CENT,rounding=ROUND_HALF_UP)) for k in keys]+[str(netc.quantize(CENT,rounding=ROUND_HALF_UP)),str(profit.quantize(CENT,rounding=ROUND_HALF_UP))])
with (OUT/'department_summary.csv').open('w',encoding='utf-8',newline='') as f:
    w=csv.writer(f);w.writerow(['department','units','gross_sales','discounts','net_sales','cogs'])
    costs_by_dept=defaultdict(lambda:D(0))
    line_dept={(x['order_number'],x['line_no']):x['department'] for x in lines}
    for a in sale_cost: costs_by_dept[line_dept[(a['order_number'],a['line_no'])]]+=D(a['unit_cost'])*int(a['quantity'])
    for dep,v in sorted(departments.items()): w.writerow([dep,int(v['units']),str(v['gross_sales']),str(v['discounts']),str(v['gross_sales']-v['discounts']),str(costs_by_dept[dep])])
with (OUT/'ending_inventory_by_department_location.csv').open('w',encoding='utf-8',newline='') as f:
    w=csv.writer(f);w.writerow(['department','location_code','quantity','fifo_value'])
    inv=defaultdict(lambda:[0,D(0)])
    for layer in layers:
        if int(layer['quantity_remaining'])<=0:continue
        dep=variant_by_sku[layer['sku']]['dept']; b=inv[(dep,layer['location_code'])];b[0]+=int(layer['quantity_remaining']);b[1]+=D(layer['unit_cost'])*int(layer['quantity_remaining'])
    for (dep,loc),v in sorted(inv.items()): w.writerow([dep,loc,v[0],str(money(v[1]))])
summary['net_cogs']=str(money(sum(order_cost.values())-sum((D(a['unit_cost'])*int(a['quantity']) for a in return_cost_links),D(0))))
summary['gross_profit_after_refunds']=str(money(D(summary['net_merchandise_sales'])-D(summary['refunds'])-D(summary['net_cogs'])))
assert sum(layer_sum.values())==summary['ending_stock_total']
(OUT/'generation_summary.json').write_text(json.dumps(summary,indent=2)+'\n',encoding='utf-8')
assumptions={'random_seed':SEED,'period':'2023-12-01 through 2026-11-30 inclusive; Asia/Manila','monthly_demand':'Variable 900–1,220 monthly orders; 1,000 baseline adjusted by season and deterministic day weights.','channels':'35% Online and 65% Walk-in target.','fulfillment':'Online 70% Delivery at PHP 100, 30% Click & Collect at PHP 0; POS has no delivery fee.','payments':'Completed orders are successful; cancelled attempts are failed/expired and excluded from recognized revenue.','tax':'Tax-exclusive 12%; POS tax is on undiscounted merchandise, and online tax is on discounted merchandise plus delivery fee; returns refund item net subtotal and do not refund tax.','discounts':'Online only: 13% promotional order rate using 3%, 5%, or 8% order-wide codes with RPC-compatible proportional line allocation and a final-line rounding remainder; Walk-in POS discount is zero. Codes and redeemed/released status are recorded.','returns':'0.8% of completed orders; one item; grade A Sellable or grade C Write-Off.','customers':'80 synthetic .example customers plus anonymous walk-in orders; no Auth identities.','acquisition_costs':'42%–58% of year-adjusted retail price, product-specific, supplier- and period-documented synthetic assumptions.','stock':'Zero opening. Monthly replenishment enters CENTRAL-WH; FIFO transfers supply MAIN-STORE; ending stock is derived from layer receipts, transfers, sales, return restocks and lifecycle write-offs.','staff':'Actors are selected by approved roster role, workplace and employment period. No Auth or security events are backdated.','supplier_specialization':profiles,'limitations':'No supplier payment ledger or external payment/email/sync effects.'}
(OUT/'assumptions_provenance.json').write_text(json.dumps(assumptions,indent=2)+'\n',encoding='utf-8')
print(json.dumps(summary,indent=2))
