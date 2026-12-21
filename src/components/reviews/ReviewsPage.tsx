"use client";
import {useCallback,useEffect,useState} from "react";
import {supabase} from "../../lib/supabase";
import ProductArtwork from "../ProductArtwork";
import s from "./feedback.module.css";

type Status="Approved"|"Rejected"|"Pending";
type Action=Status|"Reply";
type EventRow={action:Action;moderator:string;staff:number;at:string;reason:string|null;reply:string|null;synthetic_batch?:string|null};
type Row={id:number;product_id:number;name:string;slug:string;image_url:string|null;department:string|null;customer:string;rating:number;review_text:string|null;status:Status;created_at:string;updated_at:string;verified:boolean;order_number:string|null;order_date:string|null;sale_status:string|null;line_id:number;sku:string;history:EventRow[];synthetic_batch?:string|null};
const queues=["All","Pending","Approved","Rejected"] as const;
const reasons=["Spam or advertising","Threats or abusive content","Personal information","Unrelated content","Fraudulent content"];
const dateKey=(stamp:string)=>new Date(stamp).toLocaleDateString("sv-SE",{timeZone:"Asia/Manila"});
const date=(stamp:string)=>new Date(stamp).toLocaleString("en-PH",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Manila"});
const mean=(rows:Row[])=>rows.reduce((sum,r)=>sum+r.rating,0)/rows.length;
function groups(rows:Row[],key:(r:Row)=>string){
 const map=new Map<string,Row[]>();
 for(const r of rows){const k=key(r);if(!map.has(k))map.set(k,[]);map.get(k)!.push(r)}
 return Array.from(map,([id,list])=>({id,name:list[0].name,n:list.length,avg:mean(list)}));
}
function Stats({rows}:{rows:Row[]}){
 const approved=rows.filter(r=>r.status==="Approved");
 const months=groups(approved,r=>dateKey(r.created_at).slice(0,7)).sort((a,b)=>a.id.localeCompare(b.id)).slice(-6);
 const depts=groups(approved,r=>r.department||"Unassigned").sort((a,b)=>b.avg-a.avg);
 const ranked=groups(approved,r=>String(r.product_id)).filter(g=>g.n>=3).sort((a,b)=>b.avg-a.avg||b.n-a.n);
 return <>
 <div className={s.metrics}>{[["Total reviews",rows.length],["Pending",rows.filter(r=>r.status==="Pending").length],["Approved",approved.length],["Approved average",approved.length?mean(approved).toFixed(2)+" / 5":"—"]].map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
 <details className={s.insights}><summary>Rating insights · approved reviews</summary>
 <div className={s.charts}>
 <section><h3>Rating distribution</h3>{[5,4,3,2,1].map(n=>{const count=approved.filter(r=>r.rating===n).length;return <div className={s.bar} key={n}><span>{n} ★</span><progress aria-label={n+" stars"} value={count} max={approved.length||1}/><b>{count} {approved.length?"("+Math.round(count*100/approved.length)+"%)":""}</b></div>})}</section>
 <section><h3>Monthly satisfaction</h3><small>Average stars · latest six months with reviews</small>
 {!months.length&&<p>No approved reviews yet.</p>}
 {months.map(g=><div className={s.split} key={g.id}><span>{g.id}</span><b>{g.avg.toFixed(2)} ★ · {g.n} reviews</b></div>)}</section>
 <section><h3>Departments</h3>{!depts.length&&<p>No department ratings yet.</p>}{depts.map(g=><div key={g.id} className={s.split}><span>{g.id}</span><b>{g.avg.toFixed(2)} ★ ({g.n})</b></div>)}</section>
 <section><h3>Product rankings</h3><small>At least 3 approved reviews per product</small>
 {ranked.length<2?<p>Two qualifying products needed for comparison.</p>:ranked[0].avg===ranked[ranked.length-1].avg?<p>All qualifying products are tied at {ranked[0].avg.toFixed(2)} ★.</p>:["Highest","Lowest"].map((label,i)=><div key={label}><strong>{label}</strong>{ranked.filter(g=>g.avg===ranked[i?ranked.length-1:0].avg).map(g=><div key={g.id} className={s.split}><span>{g.name}</span><b>{g.avg.toFixed(2)} ★ ({g.n})</b></div>)}</div>)}</section>
 </div></details>
 </>;
}
function exportRows(rows:Row[]){
 const quote=(x:unknown)=>'"'+String(x??"").replace(/^[\s\u0000-\u001f]*[=+@-]/,"'$&").replaceAll('"','""')+'"';
 const csv=[["Review","Submitted (Manila)","Product","Department","Display name","Rating","Review text","Verified purchase","Status","Last decision","Provenance batch"],...rows.map(r=>[r.id,date(r.created_at),r.name,r.department,r.customer,r.rating,r.review_text,r.verified?"Yes":"No",r.status,r.history[0]?.action,r.synthetic_batch||"Customer submitted"])].map(row=>row.map(quote).join(",")).join("\r\n");
 const a=document.createElement("a");a.download="ProGear-reviews-"+dateKey(new Date().toISOString())+".csv";
 a.href=URL.createObjectURL(new Blob(["\ufeff",csv],{type:"text/csv;charset=utf-8"}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

function Decision({r,refresh,canModerate,canTrace}:{r:Row;refresh:(msg:string)=>void;canModerate:boolean;canTrace:boolean}){
 const [action,setAction]=useState<Action|"">("");
 const [note,setNote]=useState("");
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 async function submit(){
  if(!action||busy)return;
  setBusy(true);setError("");
  try{
   const {error}=await supabase.rpc("pg_feedback_act",{target:r.id,expected:r.updated_at,decision:action,note:note.trim()||null});
   if(error){setError(error.code==="42501"?"Access denied. Check your staff session and MFA.":error.message.includes("Review changed")?"This review changed. Refresh before deciding.":"Unable to save. Check the decision and try again.");return}
   refresh(action==="Reply"?"Management reply published.":"Review moved to "+action+".");
  }finally{setBusy(false)}
 }
 return <div className={s.detail}>
 <section><h3>Purchase evidence</h3><p>{r.verified?"Verified completed purchase":"Purchase could not be verified"}</p>
 {canTrace&&r.order_number&&<p>Order {r.order_number} · Line {r.line_id} · {r.sku}<br/>{r.sale_status} · {r.order_date&&date(r.order_date)}</p>}
 <h3>Moderation history</h3>{!r.history.length&&<p>No staff decisions yet.</p>}
 {r.history.map((event,i)=><div className={s.event} key={i}><b>{event.action==="Pending"?"Returned to pending":event.action}</b> · {event.moderator} (#{event.staff}){event.synthetic_batch&&" · Synthetic initialization"}<br/><small>{date(event.at)}</small>{(event.reason||event.reply)&&<p>{event.reason||event.reply}</p>}</div>)}</section>
 {canModerate&&<section><h3>Moderate feedback</h3>
 <p>Keep critical feedback visible. A low score or negative opinion is never a reason to reject a review.</p>
 <form onSubmit={e=>{e.preventDefault();void submit()}}>
 <label>Action<select required disabled={busy} value={action} onChange={e=>{setAction(e.target.value as Action);setNote("");setError("")}}>
 <option value="">Choose an action</option>
 {r.status!=="Approved"&&<option value="Approved">Approve</option>}
 {r.status!=="Rejected"&&<option value="Rejected">Reject for a policy violation</option>}
 {r.status!=="Pending"&&<option value="Pending">Reopen for consideration</option>}
 {r.status==="Approved"&&<option value="Reply">Publish management reply</option>}</select></label>
 {action==="Rejected"&&<label>Required rejection reason<select required disabled={busy} value={note} onChange={e=>setNote(e.target.value)}><option value="">Select a policy violation</option>{reasons.map(reason=><option key={reason}>{reason}</option>)}</select></label>}
 {action==="Reply"&&<label>Public reply<textarea required maxLength={1500} rows={4} placeholder="Respond as ProGear management. Do not include personal or transaction details." value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/><small>The latest reply replaces the previous public reply.</small></label>}
 {error&&<p role="alert">{error}</p>}
 <button className={s.primary} disabled={busy||!action||((action==="Rejected"||action==="Reply")&&!note.trim())}>{busy?"Saving…":action==="Reply"?"Publish reply":"Confirm decision"}</button></form></section>}
 </div>
}

const blank={term:"",department:"",rating:"",from:"",to:"",status:"All",sort:"Newest"};
export default function ReviewsPage({permissions=[]}:{permissions?:string[]}){
 const can=(name:string)=>permissions.includes("*")||permissions.includes(name);
 const [rows,setRows]=useState<Row[]>([]);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState(false);
 const [notice,setNotice]=useState("");
 const [filter,setFilter]=useState(blank);
 const [page,setPage]=useState(1);
 const [open,setOpen]=useState<number|null>(null);
 const [revision,setRevision]=useState(0);
 const refresh=useCallback((msg:string)=>{setNotice(msg);setLoading(true);setOpen(null);setRevision(n=>n+1)},[]);
 useEffect(()=>{
  let live=true;
  async function load(){
   const {data,error}=await supabase.rpc("pg_feedback_list");
   if(live){setRows(error?[]:data||[]);setError(!!error);setLoading(false)}
  }
  void load();return ()=>{live=false};
 },[revision]);
 function change(k:keyof typeof blank,v:string){setFilter(f=>({...f,[k]:v}));setPage(1);setOpen(null)}
 if(!can("reviews.view"))return <p>Staff access required.</p>;
 const invalid=Boolean(filter.from&&filter.to&&filter.from>filter.to);
 const filtered=rows.filter(r=>(!filter.department||r.department===filter.department)&&(!filter.rating||r.rating===Number(filter.rating))&&(!filter.from||dateKey(r.created_at)>=filter.from)&&(!filter.to||dateKey(r.created_at)<=filter.to)&&[r.name,r.customer,r.review_text].some(x=>x?.toLowerCase().includes(filter.term.trim().toLowerCase())));
 const visible=filtered.filter(r=>filter.status==="All"||filter.status===r.status).sort((a,b)=>{
 const delta=Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id;
 return filter.sort==="Highest rating"?b.rating-a.rating||delta:filter.sort==="Lowest rating"?a.rating-b.rating||delta:filter.sort==="Oldest"?-delta:delta});
 const pages=Math.max(1,Math.ceil(visible.length/10)),current=Math.min(page,pages);
 return <div className={s.root}>
 <header className={s.head}><div><small>Customer experience</small><h1>Reviews &amp; Feedback</h1><p>Review verified purchases and respond to customers.</p></div>
 <div className={s.tools}><button disabled={loading} onClick={()=>refresh("")}>Refresh</button><button className={s.primary} disabled={loading||!visible.length||invalid} onClick={()=>exportRows(visible)}>Export CSV ({visible.length})</button></div></header>
 {notice&&<p role="status">{notice}</p>}
 {loading?<p role="status">Loading feedback…</p>:error?<p role="alert">Could not load reviews. Check staff access and MFA, then refresh.</p>:<>
 <div className={s.filters}>
 <label>Search<input type="search" placeholder="Product, customer or text" value={filter.term} onChange={e=>change("term",e.target.value)}/></label>
 <label>Department<select value={filter.department} onChange={e=>change("department",e.target.value)}><option value="">All departments</option>{Array.from(new Set(rows.map(r=>r.department).filter(Boolean))).sort().map(d=><option key={d}>{d}</option>)}</select></label>
 <label>Rating<select value={filter.rating} onChange={e=>change("rating",e.target.value)}><option value="">All ratings</option>{[5,4,3,2,1].map(n=><option key={n} value={n}>{n} ★</option>)}</select></label>
 <label>From<input type="date" value={filter.from} onChange={e=>change("from",e.target.value)}/></label>
 <label>Through<input type="date" value={filter.to} onChange={e=>change("to",e.target.value)}/></label>
 <button onClick={()=>{setFilter(blank);setPage(1);setOpen(null)}}>Clear filters</button></div>
 {invalid?<p role="alert">Choose an end date on or after the start date.</p>:<>
 <small>Metrics across all queues · filtered by search, department, stars and Manila submission dates</small>
 {rows.some(r=>r.synthetic_batch)&&<p className={s.insights}>{filtered.filter(r=>r.synthetic_batch).length} synthetic historical reviews in this filtered set. These are examples linked to recorded purchases, not genuine customer endorsements.</p>}
 <Stats rows={filtered}/>
 <div className={s.head}><div className={s.tools}>{queues.map(q=><button key={q} aria-pressed={filter.status===q} onClick={()=>change("status",q)}>{q} {q==="All"?filtered.length:filtered.filter(r=>r.status===q).length}</button>)}</div>
 <select aria-label="Sort reviews" value={filter.sort} onChange={e=>change("sort",e.target.value)}>{["Newest","Oldest","Highest rating","Lowest rating"].map(x=><option key={x}>{x}</option>)}</select></div>
 {!visible.length&&<div className={s.empty}><h3>{rows.length?"No matching reviews":"No reviews yet"}</h3><p>{rows.length?"Change the filters or queue.":"Reviews will appear here after customers submit feedback on completed purchases."}</p></div>}
 {visible.slice((current-1)*10,current*10).map(r=><article className={s.card} key={r.id}>
 <div className={s.line}><ProductArtwork product={{...r,id:r.product_id}} className={s.thumb}/>
 <div><h3>{r.name}</h3><small>{r.department} · {r.customer} · {date(r.created_at)}{r.synthetic_batch&&" · Synthetic historical feedback"}</small>
 <div className={s.score}><span aria-label={r.rating+" out of 5"}>{"★".repeat(r.rating)}{"☆".repeat(5-r.rating)}</span> <b data-status={r.status}>{r.status}</b></div>
 {r.review_text&&r.review_text.length>180?<details><summary>{r.review_text.slice(0,155)}… Read full review</summary><p>{r.review_text}</p></details>:<p>{r.review_text||"Rating only"}</p>}</div>
 <button aria-expanded={open===r.id} onClick={()=>setOpen(open===r.id?null:r.id)}>{open===r.id?"Close details":"Review details"}</button></div>
 {open===r.id&&<Decision r={r} refresh={refresh} canModerate={can("reviews.moderate")} canTrace={can("sales.history.view")}/>}</article>)}
 {pages>1&&<div className={s.tools}><button disabled={current===1} onClick={()=>setPage(current-1)}>Previous</button>Page {current} of {pages}<button disabled={current===pages} onClick={()=>setPage(current+1)}>Next</button></div>}
 </>}
 </>}</div>
}
