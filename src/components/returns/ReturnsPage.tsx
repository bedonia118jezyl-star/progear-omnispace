"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import ManagerDialog from "@/components/ui/ManagerDialog";

const API = process.env.NEXT_PUBLIC_API_URL;
import ProductArtwork from "../ProductArtwork";
type ReturnItem = { id:number; quantity:number; condition?:string|null; disposition_processed_at?:string|null; product?:{name:string}|null; variant?:{sku:string;size?:string|null;color?:string|null}|null; sale_item?:{id?:number;unit_price:number|string;subtotal:number|string}|null };
type ReturnRow = { id:number; sale_id:number; return_number:string; return_date:string; approved_at?:string|null; reason?:string|null; status:string; refund_amount:number|string; notes?:string|null; sale?:{order_number?:string;payment_status?:string;total_amount?:number|string}; items:ReturnItem[] };
const money=(v:number|string|undefined)=>new Intl.NumberFormat("en-PH",{style:"currency",currency:"PHP"}).format(Number(v||0));
const when=(v:string)=>new Date(v).toLocaleString("en-PH", {dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Manila"});

export default function ReturnsPage({ permissions = [] }: { permissions?: string[] }){
  const canView = permissions.includes("*") || permissions.includes("returns.view");
  const canApprove = permissions.includes("*") || permissions.includes("returns.approve");
  const canReject = permissions.includes("*") || permissions.includes("returns.reject");
  const [rows,setRows]=useState<ReturnRow[]>([]);
  const [loading,setLoading]=useState(canView);
  const [loadFailed,setLoadFailed]=useState(false);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState<number|null>(null);
  const [filter,setFilter]=useState("All");
  const [query,setQuery]=useState("");
  const [actionDialog,setActionDialog]=useState<{id:number;action:"approve"|"reject"}|null>(null);
  const [rejectionReason,setRejectionReason]=useState("");

  const load=useCallback(async()=>{
    await Promise.resolve();
    if(!canView){setRows([]);setLoading(false);return;}
    setLoading(true);setLoadFailed(false);setError("");
    try{
      const {data}=await supabase.auth.getSession();
      const response=await fetch(`${API}/returns/staff/list?limit=200`,{headers:{Authorization:`Bearer ${data.session?.access_token}`},cache:"no-store"});
      const body=await response.json();
      if(!response.ok)throw new Error(body.detail||"Unable to load returns.");
      setRows(body.returns||[]);
    }catch(e){setLoadFailed(true);setError(e instanceof Error?e.message:"Unable to load returns.");}
    finally{setLoading(false);}
  },[canView]);
  useEffect(()=>{const task=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(task);},[load]);

  async function act(id:number,action:"approve"|"reject",reason:string){
    if ((action === "approve" && !canApprove) || (action === "reject" && !canReject)) return;
    if(action==="reject"&&!reason.trim())return;
    setBusy(id);setError("");
    try{
      const {data}=await supabase.auth.getSession();
      const response=await fetch(`${API}/returns/${id}/${action}`,{
        method:"POST",headers:{Authorization:`Bearer ${data.session?.access_token}`,"Content-Type":"application/json"},
        body:action==="reject"?JSON.stringify({reason}):"{}"
      });
      const body=await response.json();if(!response.ok)throw new Error(body.detail||`Unable to ${action} return.`);
      setActionDialog(null);setRejectionReason("");
      await load();
    }catch(e){setError(e instanceof Error?e.message:`Unable to ${action} return.`);}
    finally{setBusy(null);}
  }

  const filtered=useMemo(()=>rows.filter(r=>(filter==="All"||r.status===filter)&&`${r.return_number} ${r.sale?.order_number||""} ${r.reason||""}`.toLowerCase().includes(query.toLowerCase())),[rows,filter,query]);
  const count=(s:string)=>rows.filter(r=>r.status===s).length;

  if (!canView) return <section className="rounded-xl border bg-white p-6 text-sm text-slate-600">Your role can access cancellations, but does not have permission to view return requests.</section>;

  return <section className="space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold tracking-widest text-slate-500">CUSTOMER SERVICE / AFTER-SALES</p><h1 className="mt-1 text-2xl font-bold text-slate-900">Returns &amp; Cancellations</h1><p className="mt-1 text-sm text-slate-500">Review return requests, approve or reject cases, and track refund/disposition progress.</p></div>
      <button onClick={()=>void load()} disabled={loading} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60">{loading?"Refreshing…":"Refresh"}</button>
    </header>
    <div className="grid gap-3 sm:grid-cols-4">
      {["Pending","Approved","Rejected","Completed"].map(s=><article key={s} className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">{s} requests</p><p className="mt-2 text-2xl font-bold">{count(s)}</p></article>)}
    </div>
    {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    <div className="flex flex-wrap gap-3 rounded-xl border bg-white p-3">
      <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search return or order number..." className="min-w-56 flex-1 rounded-lg border px-3 py-2 text-sm"/>
      <select value={filter} onChange={e=>setFilter(e.target.value)} className="rounded-lg border px-3 py-2 text-sm">{["All","Pending","Approved","Rejected","Completed"].map(s=><option key={s}>{s}</option>)}</select>
    </div>
    {loading?<div role="status" className="rounded-xl border bg-white p-6 text-sm text-slate-500">Loading return requests…</div>:loadFailed?<div className="rounded-xl border border-red-200 bg-red-50 p-8 text-center text-sm text-red-700">Return requests could not be loaded. Refresh to try again.</div>:filtered.length===0?<div className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500">{filter!=="All"||query.trim()?"No return requests match these filters.":"No return requests have been submitted."}</div>:
      <div className="space-y-4">{filtered.map(r=><article key={r.id} className="rounded-xl border bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><div className="flex flex-wrap items-center gap-2"><h2 className="font-bold text-slate-900">{r.return_number}</h2><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs">{r.status}</span></div><p className="mt-1 text-sm text-slate-500">{r.items.reduce((n,i)=>n+i.quantity,0)} units · Order {r.sale?.order_number||`#${r.sale_id}`} · {r.approved_at ? `Approved ${when(r.approved_at)}` : `Return date ${when(r.return_date)}`}</p></div>
          <div className="text-right"><p className="text-xs text-slate-500">Refund recorded</p><p className="font-bold">{money(r.refund_amount)}</p></div>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2"><div><p className="text-xs font-semibold uppercase text-slate-500">Reason</p><p className="mt-1 text-sm">{r.reason||"No reason supplied"}</p></div><div><p className="text-xs font-semibold uppercase text-slate-500">Order total</p><p className="mt-1 text-sm">{money(r.sale?.total_amount)}</p></div></div>
        <div className="mt-4 overflow-x-auto rounded-lg border"><table className="w-full min-w-[520px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-2">Item</th><th className="px-3 py-2">SKU</th><th className="px-3 py-2">Qty</th><th className="px-3 py-2">Unit price</th><th className="px-3 py-2">Disposition</th></tr></thead><tbody>{r.items.map(i=><tr key={i.id} className="border-t"><td className="px-3 py-2">{i.product&&<ProductArtwork className="ops-thumb" product={i.product}/>}{i.product?.name||`Sale item #${i.sale_item?.id||""}`}</td><td className="px-3 py-2">{i.variant?.sku||"—"}</td><td className="px-3 py-2">{i.quantity}</td><td className="px-3 py-2">{money(i.sale_item?.unit_price)}</td><td className="px-3 py-2">{i.disposition_processed_at?"Processed":"Pending"}</td></tr>)}</tbody></table></div>
        {r.notes&&<p className="mt-3 text-sm text-slate-600">Notes: {r.notes}</p>}
        {r.status === "Pending" && (canApprove || canReject) && <div className="mt-4 flex flex-wrap justify-end gap-2">{canReject && <button disabled={busy === r.id} onClick={() => {setRejectionReason("");setActionDialog({id:r.id,action:"reject"});}} className="rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-50">Reject</button>}{canApprove && <button disabled={busy === r.id} onClick={() => setActionDialog({id:r.id,action:"approve"})} className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50">Approve return</button>}</div>}
      </article>)}</div>}
    <p className="text-xs text-slate-500">Refunds and inventory disposition remain separate controlled actions. Approval does not automatically issue a refund or restock returned goods.</p>
    {actionDialog && <ManagerDialog title={actionDialog.action==="approve"?"Approve this return?":"Reject this return?"} widthClass="max-w-md" onClose={()=>{if(busy!==actionDialog.id)setActionDialog(null);}}>
      <form onSubmit={(event)=>{event.preventDefault();void act(actionDialog.id,actionDialog.action,rejectionReason);}}>
        <p className="text-xs font-bold tracking-[.14em] text-slate-500">RETURN REQUEST #{actionDialog.id}</p>
        {actionDialog.action==="approve"?<p className="mt-2 text-sm leading-6 text-slate-600">The decision is recorded. Refunds and returned-item disposition remain separate actions.</p>:<label className="mt-4 block text-sm font-medium text-slate-700">Internal rejection reason<textarea required autoFocus maxLength={500} rows={4} value={rejectionReason} onChange={(event)=>setRejectionReason(event.target.value)} className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2.5" placeholder="Explain why this request is rejected" /></label>}
        <div className="mt-6 flex justify-end gap-2"><button type="button" disabled={busy===actionDialog.id} onClick={()=>setActionDialog(null)} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50">Cancel</button><button type="submit" disabled={busy===actionDialog.id||(actionDialog.action==="reject"&&!rejectionReason.trim())} className={`rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 ${actionDialog.action==="reject"?"bg-red-700 hover:bg-red-800":"bg-[#176b50] hover:bg-[#104c3b]"}`}>{busy===actionDialog.id?"Saving…":actionDialog.action==="approve"?"Approve return":"Reject return"}</button></div>
      </form>
    </ManagerDialog>}
  </section>;
}
