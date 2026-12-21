"use client";
import { useEffect, useRef, useState } from "react";
import { paymentStage, prepaid } from "../../lib/checkout-payment";
import ProductArtwork from "../../components/ProductArtwork";
import { OrderReview } from "./Reviews";
import styles from "./customer.module.css";

export type Money = number | string;
export type Order = { id:number; order_number?:string; status:string; payment_status:string; payment_method:string; subtotal:Money; discount:Money; delivery_fee:Money; tax_amount:Money; total_amount:Money; fulfillment_method:string; created_at:string; order_date?:string; items?:OrderItem[]; payment?:{status:string}|null; fulfillment?:{status:string}|null };
export type OrderItem = {id:number;variant_id:number;quantity:number;unit_price:Money;subtotal:Money;discount_amount:Money;product?:{id:number;name:string;slug?:string;image_url?:string|null}|null;variant?:{id:number;sku?:string;size?:string|null;color?:string|null;material?:string|null}|null};
export type OrderDetail = {order:Order&{shipping_address?:string};items:OrderItem[];payment?:{id:number;status:string;amount:Money;expires_at?:string|null;payment_method:string;reference_number?:string|null;paid_at?:string|null;created_at?:string}|null;fulfillment?:{status:string;tracking_number?:string|null;fulfillment_method:string;assigned_at?:string;accepted_at?:string;ready_at?:string;shipped_at?:string;completed_at?:string}|null;fulfillment_history:{previous_status?:string;new_status:string;event_type:string;created_at:string}[];location?:{name:string;code:string;address?:string|null}|null;cancellations?:{id:number;status:string;reason:string;requested_at:string;processed_at?:string|null}[];returns?:{id:number;return_number:string;status:string;return_reason:string;return_date:string;refund_amount:Money;approved_at?:string|null}[];refunds?:{id:number;amount:Money;status:string;refund_method:string;processed_at?:string|null;reference_number?:string|null;return_id?:number|null;cancellation_id?:number|null}[];can_cancel?:boolean};
export type Quote = {lines:{variant_id:number;quantity:number;unit_price:Money;subtotal:Money}[];subtotal:Money;discount:Money;delivery_fee:Money;tax_rate:Money;tax_amount:Money;total_amount:Money;discount_code_id?:number|null;discount_code?:string|null;fulfillment_method:string;payment_method:string};
export type Request = <T,>(path:string,init?:RequestInit)=>Promise<T>;
const money=(v:Money|null|undefined)=>new Intl.NumberFormat("en-PH",{style:"currency",currency:"PHP"}).format(Number(v??0));
const date=(v?:string|null)=>v?new Date(v).toLocaleString("en-PH",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Manila"}):"—";
const label=(item:OrderItem)=>[item.variant?.size,item.variant?.color,item.variant?.material].filter(Boolean).join(" · ")||item.variant?.sku||"Variant "+item.variant_id;
export function Status({value}:{value:string}) {return <span className={styles.orderStatus} data-state={value.toLowerCase().replace(/\s+/g,"-")}>{value}</span>}
export function Totals({value}:{value:Pick<Order,"subtotal"|"discount"|"tax_amount"|"delivery_fee"|"total_amount">}) {
 return <dl className={styles.orderTotals}><div><dt>Merchandise subtotal</dt><dd>{money(value.subtotal)}</dd></div><div><dt>Discount</dt><dd>−{money(value.discount)}</dd></div><div><dt>Delivery fee</dt><dd>{money(value.delivery_fee)}</dd></div><div><dt>Tax</dt><dd>{money(value.tax_amount)}</dd></div><div className={styles.payable}><dt>Total payable</dt><dd>{money(value.total_amount)}</dd></div></dl>;
}
function States({order,payment,fulfillment}:{order:Order;payment?:string;fulfillment?:string}){
 return <div className={styles.badgeGroup}>
   <span>Order <Status value={order.status}/></span>
   <span>Payment <Status value={payment||order.payment_status}/></span>
   {fulfillment&&<span>Fulfillment <Status value={prepaid(order.payment_method)&&order.payment_status==="Unpaid"&&order.status==="Pending"?"On hold for payment":fulfillment}/></span>}
 </div>
}
export function OrderHistory({request,open}:{request:Request;open:(id:number)=>void}){
 const [query,setQuery]=useState("");const [search,setSearch]=useState("");const [status,setStatus]=useState("");const [sort,setSort]=useState("newest");const [page,setPage]=useState(0);const [rows,setRows]=useState<Order[]>([]);const [more,setMore]=useState(false);const [loading,setLoading]=useState(true);const [error,setError]=useState("");const [revision,setRevision]=useState(0);
 const size=10;
 useEffect(()=>{const t=window.setTimeout(()=>{setSearch(query.trim());setPage(0)},300);return()=>window.clearTimeout(t)},[query]);
 useEffect(()=>{const controller=new AbortController();queueMicrotask(()=>{if(!controller.signal.aborted){setLoading(true);setError("")}});const params=new URLSearchParams({offset:String(page*size),page_size:String(size),search,status_filter:status,sort});request<{orders:Order[];has_more:boolean}>("/orders/?"+params,{signal:controller.signal}).then(d=>{if(!controller.signal.aborted){setRows(d.orders||[]);setMore(d.has_more)}}).catch((e:unknown)=>{if(!controller.signal.aborted){setRows([]);setError(e instanceof Error?e.message:"Unable to load orders.")}}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});return()=>controller.abort()},[request,page,search,status,sort,revision]);
 return <div className={styles.orderHistory}>
  <div className={styles.orderFilters}><label>Search orders<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Order reference or product name"/></label><label>Status<select value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}><option value="">All orders</option>{["Pending","Confirmed","Processing","Pending Store Acceptance","Ready to Pick & Pack","Ready for Pickup","Shipped","Completed","Cancelled","Paid","Unpaid","Refunded"].map(x=><option key={x}>{x}</option>)}</select></label><label>Sort by<select value={sort} onChange={e=>{setSort(e.target.value);setPage(0)}}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label></div>
  {loading?<p className={styles.orderFeedback} role="status">Loading your orders…</p>:error?<div role="alert" className={styles.orderFeedback}>{error}<button className={styles.secondaryButton} onClick={()=>setRevision(x=>x+1)}>Try again</button></div>:rows.length===0?<div className={styles.emptyState}><h3>{search||status?"No matching orders":"No orders yet"}</h3><p>{search||status?"Try changing your filters.":"Your purchases and their updates will appear here."}</p>{(search||status)&&<button onClick={()=>{setQuery("");setSearch("");setStatus("");setPage(0)}}>Clear filters</button>}</div>:<div className={styles.orderCards}>{rows.map(o=><article key={o.id} className={styles.orderCard}>
   <div className={styles.orderCardTop}><div><strong>{o.order_number||"Order #"+o.id}</strong><p>{date(o.created_at||o.order_date)}</p></div><States order={o} payment={o.payment?.status} fulfillment={o.fulfillment?.status}/></div>
   <div className={styles.orderCardBody}><div className={styles.orderPreview}>{(o.items||[]).slice(0,3).map(i=><div key={i.id} className={styles.orderThumb}><ProductArtwork product={i.product}/></div>)}<div><b>{o.items?.[0]?.product?.name||"Order items"}</b><p>{(o.items||[]).reduce((n,i)=>n+i.quantity,0)} item(s) · {o.fulfillment_method}</p>{(o.items?.length??0)>1&&<small>+{o.items!.length-1} more variant(s)</small>}</div></div><div className={styles.orderCardAction}><b>{money(o.total_amount)}</b><button className={styles.secondaryButton} onClick={()=>open(o.id)}>View order</button></div></div>
  </article>)}</div>}
  <div className={styles.pagination}><button className={styles.secondaryButton} disabled={page===0||loading} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page+1}</span><button className={styles.secondaryButton} disabled={!more||loading} onClick={()=>setPage(p=>p+1)}>Next</button></div>
 </div>
}
export function OrderDetails({resume,view,detail,confirmation,request,refresh,back,shop,buyAgain,reviews}:{resume:()=>void;view:()=>void;detail:OrderDetail;confirmation:boolean;request:Request;refresh:()=>Promise<void>;back:()=>void;shop:()=>void;buyAgain:()=>void;reviews:()=>void}) {
 const {order,items,payment,fulfillment,fulfillment_history,location}=detail;
 const [reason,setReason]=useState("");const [cancelOpen,setCancelOpen]=useState(false);const [message,setMessage]=useState("");const [busy,setBusy]=useState(false);const lock=useRef(false);
 const paid=order.payment_status==="Paid" || payment?.status==="Successful";
 const online=prepaid(order.payment_method)&&Number(order.total_amount)>0;
 const [now,setNow]=useState(()=>Date.now());
 const deadline=payment?.expires_at?Date.parse(payment.expires_at):NaN;
 useEffect(()=>{
   if(!Number.isFinite(deadline)||deadline<=now)return;
   const timer=setTimeout(()=>setNow(Date.now()),Math.min(deadline-now+50,2147483647));
   return ()=>clearTimeout(timer);
 },[deadline,now]);
 const expired=deadline<=now;
 const stage=paymentStage(order,payment?.status,expired);
 const sim=online&&stage==="Awaiting payment"&&payment?.payment_method===order.payment_method&&Number(payment.amount)===Number(order.total_amount)&&Number.isFinite(deadline);
 useEffect(()=>{
   if(confirmation&&stage==="Confirmed"&&window.location.hash==="#payment-"+order.id)
     window.history.replaceState(null,"","#confirmation-"+order.id);
 },[confirmation,stage,order.id]);
 const canCancel=detail.can_cancel===true;
 const refunded=(detail.refunds||[]).filter(r=>r.status==="Successful").reduce((n,r)=>n+Math.round(Number(r.amount)*100),0)/100;
 async function action(path:string,body?:object){if(lock.current)return;lock.current=true;setBusy(true);setMessage("");try{await request(path,{method:"POST",...(body?{body:JSON.stringify(body)}:{})});setMessage("Your order has been updated.");setCancelOpen(false);await refresh()}catch(e){setMessage(e instanceof Error?e.message:"Unable to update the order. Refresh to check its latest status.")}finally{lock.current=false;setBusy(false)}}
 function print(){window.print()}
 const steps=order.fulfillment_method==="Delivery"?["Order placed","Payment / collection arrangement","Pick & pack","Shipped","Completed"]:["Order placed","Payment / collection arrangement","Pick & pack","Ready for pickup","Collected"];
 // Only mark stages evidenced by actual records; history is the definitive timeline.
 const done=[true,paid,!!fulfillment?.ready_at||!!fulfillment?.shipped_at||!!fulfillment?.completed_at,order.fulfillment_method==="Delivery"?!!fulfillment?.shipped_at:!!fulfillment?.ready_at,!!fulfillment?.completed_at&&order.status==="Completed"];
 const guidance=order.status==="Cancelled"?"This order was cancelled.":order.status==="Completed"?"This order is complete.":
   payment?.status==="Pending"&&expired?"Payment deadline passed. Refresh status before taking any further action.":
   payment?.status==="Failed"||payment?.status==="Expired"?"Payment is closed. Check order status before buying again.":
   sim?"Payment is required before fulfillment.":
   !paid&&order.payment_method==="COD"?"Pay on delivery.":!paid&&order.payment_method==="Cash"?"Pay at collection when ready.":
   fulfillment?.status==="Ready for Pickup"?"Check the collection location before pickup.":"Follow fulfillment updates in order details.";
 if(confirmation&&online&&stage!=="Confirmed")return <section className={styles.confirmation}>
   <span className={styles.kicker}>SIMULATED PAYMENT · {order.order_number||"#"+order.id}</span>
   <h2>{stage==="Failed"?"Payment failed":stage==="Expired"?"Payment expired":stage==="Cancelled"?"Order cancelled":stage}</h2>
   <p><strong>{order.payment_method} · {money(order.total_amount)}</strong></p>
   <States order={order} payment={payment?.status} fulfillment={fulfillment?.status}/>
   {payment?.expires_at&&<p>Payment deadline · {date(payment.expires_at)} (Manila)</p>}
   <p>Simulation only. No funds will move. Never enter real card or bank details.</p>
   <p>{guidance}</p>
   {sim&&payment&&<div className={styles.trackingActions}><button className={styles.primaryButton} disabled={busy} onClick={()=>void action("/payments/"+payment.id+"/simulate-success")}>Simulate successful payment</button><button className={styles.secondaryButton} disabled={busy} onClick={()=>void action("/payments/"+payment.id+"/simulate-failure")}>Simulate failed payment</button></div>}
   {message&&<p role="status">{message}</p>}
   <div className={styles.trackingActions}>
     <button className={styles.secondaryButton} disabled={busy} onClick={()=>void refresh()}>Refresh status</button>
     <button className={styles.secondaryButton} disabled={busy} onClick={view}>View order</button>
   </div>
 </section>;
 if(confirmation)return <section className={styles.confirmation}>
   <span className={styles.kicker}>ORDER REFERENCE · {order.order_number||order.id}</span>
   <h2>{online?"Payment successful · Order confirmed":order.status==="Cancelled"?"Order cancelled":"Order received"}</h2>
   <States order={order} payment={payment?.status} fulfillment={fulfillment?.status}/>
   <p><strong>{order.fulfillment_method}</strong> · {order.payment_method}</p><p>{guidance}</p>
   {items.map(i=><div className={styles.reviewLine} key={i.id}><div className={styles.orderThumb}><ProductArtwork product={i.product}/></div><div>{i.product?.name||"Purchased item"}<small>{label(i)} × {i.quantity}</small></div><b>{money(i.subtotal)}</b></div>)}
   <Totals value={order}/>
   <div className={styles.trackingActions}><button className={styles.primaryButton} onClick={view}>View order</button><button className={styles.secondaryButton} onClick={shop}>Continue shopping</button></div>
 </section>;
 return <div className={styles.trackingPage}>
  <button className={styles.backButton} onClick={back}>← All orders</button>

  <div className={styles.orderTitle}><div><h2>{order.order_number||"Order #"+order.id}</h2><p>Placed {date(order.created_at||order.order_date)} (Philippine time)</p></div><States order={order} payment={payment?.status} fulfillment={fulfillment?.status}/></div>
  <p className={styles.orderFeedback}>{guidance}</p>
   {order.status!=="Cancelled"&&<ol className={styles.progressSteps}>{steps.map((step,i)=><li key={step} data-done={done[i]}><span aria-label={done[i]?"Recorded":"Not yet recorded"}>{done[i]?"✓":i+1}</span>{step}</li>)}</ol>}
  <div className={styles.trackingActions}><button className={styles.secondaryButton} disabled={busy} onClick={()=>void refresh()}>Refresh status</button><button className={styles.secondaryButton} onClick={buyAgain} disabled={busy}>Buy again</button>{paid&&<button onClick={print} className={styles.secondaryButton}>Print / save order receipt</button>}{canCancel&&<button className={styles.cancelLink} disabled={busy} onClick={()=>setCancelOpen(x=>!x)}>Request cancellation</button>}</div>
  {cancelOpen&&<form className={styles.trackingCard} onSubmit={e=>{e.preventDefault();if(reason.trim().length>=3)void action("/cancellations/orders/"+order.id+"/request",{reason:reason.trim()})}}><h3>Request cancellation</h3><p>The store will review your request. Orders in later fulfillment stages are not eligible.</p><label>Reason<textarea required minLength={3} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label><button className={styles.primaryButton} disabled={busy}>Submit request</button></form>}
  {message&&<p role="status" className={styles.orderFeedback}>{message}</p>}
  <div className={styles.trackingGrid}>
   <section className={styles.trackingCard} data-print-receipt="true"><h3>{paid?"Order receipt":"Order summary"}</h3><p className={styles.receiptRef}>{order.order_number} · {date(order.created_at||order.order_date)}<br/>{order.payment_method} · {payment?.status||order.payment_status}</p>{items.map(i=><div key={i.id} className={styles.trackingItem}><div className={styles.orderThumb}><ProductArtwork product={i.product}/></div><div><b>{i.product?.name||"Purchased item"}</b><p>{label(i)}</p><small>{i.quantity} × {money(i.unit_price)}{Number(i.discount_amount)>0?" · Discount "+money(i.discount_amount):""}</small>{order.status==="Completed"&&i.product&&<OrderReview id={i.product.id} open={reviews}/>}</div><b>{money(Number(i.subtotal)-Number(i.discount_amount||0))}</b></div>)}<Totals value={order}/>{refunded>0&&<p>Successful refunds: <b>{money(refunded)}</b> (reported separately from the original payable amount).</p>}<p className={styles.mutedText}>Order record from ProGear. Online payments are simulated; this is not an external payment receipt or official tax invoice.</p></section>
   <div className={styles.trackingSide}><section className={styles.trackingCard}><div className={styles.cardHeading}><h3>Payment</h3><Status value={payment?.status||order.payment_status}/></div><p>{order.payment_method} · {money(payment?.amount??order.total_amount)}</p>{payment?.reference_number&&<p>Reference: <b>{payment.reference_number}</b></p>}{payment?.paid_at&&<p>Recorded paid: {date(payment.paid_at)}</p>}{payment?.expires_at&&payment.status==="Pending"&&<p>Payment deadline: {date(payment.expires_at)}{expired?" · Deadline passed; refresh status.":""}</p>}
   {sim&&payment?<button className={styles.primaryButton} disabled={busy} onClick={resume}>Resume payment</button>:payment?.status==="Failed"||payment?.status==="Expired"?<p>This payment cannot be retried on this order. Use Buy again to check current availability and place a new order.</p>:!paid&&order.payment_method==="COD"?<p>Payment is recorded by staff upon delivery.</p>:!paid&&order.payment_method==="Cash"?<p>Pay at collection when the store confirms your pickup.</p>:paid?<p>Payment is recorded as paid.</p>:null}</section>
   <section className={styles.trackingCard}><div className={styles.cardHeading}><h3>{order.fulfillment_method}</h3><Status value={fulfillment?.status||order.status}/></div>{order.shipping_address&&<p><b>Delivery address</b><br/>{order.shipping_address}</p>}{order.fulfillment_method==="Click & Collect"&&<p><b>Collection location</b><br/>{location?.code==="MAIN-STORE"?[location.name,location.address].filter(Boolean).join(" · "):"Wait for the store to confirm collection readiness and location."}</p>}{fulfillment?.tracking_number&&<p>Tracking reference: <b>{fulfillment.tracking_number}</b></p>}
   <h4>Fulfillment history</h4>{fulfillment_history.length?<ol className={styles.actualTimeline}>{fulfillment_history.map((event,index)=><li key={event.created_at+index}><b>{event.event_type}</b><span>{event.new_status}</span><time dateTime={event.created_at}>{date(event.created_at)}</time></li>)}</ol>:<p>No fulfillment updates recorded yet.</p>}</section>
   {(detail.cancellations?.length||detail.returns?.length||detail.refunds?.length)?<section className={styles.trackingCard}><h3>Returns, cancellations &amp; refunds</h3>{detail.cancellations?.map(r=><div className={styles.afterSaleRow} key={"c"+r.id}><b>Cancellation request · {r.reason}</b><Status value={r.status}/><small>{date(r.requested_at)}</small></div>)}{detail.returns?.map(r=><div className={styles.afterSaleRow} key={"r"+r.id}><b>{r.return_number} · {r.return_reason}</b><Status value={r.status}/><small>{date(r.return_date)}</small></div>)}{detail.refunds?.map(r=><div className={styles.afterSaleRow} key={"f"+r.id}><b>Refund · {money(r.amount)} · {r.refund_method}</b><Status value={r.status}/><small>{date(r.processed_at)}{r.reference_number?" · "+r.reference_number:""}</small></div>)}</section>:null}
   {order.status==="Completed"&&<section className={styles.trackingCard}><h3>Need to return an item?</h3><p>Contact ProGear with your order reference. Returns are reviewed and recorded by staff; refund updates appear here.</p></section>}</div>
  </div>
  {confirmation&&<div className={styles.trackingActions}><button className={styles.primaryButton} onClick={back}>View all orders</button><button className={styles.secondaryButton} onClick={shop}>Continue shopping</button></div>}
 </div>
}
