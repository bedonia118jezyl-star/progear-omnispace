"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import ManagerDialog from "@/components/ui/ManagerDialog";

const API = process.env.NEXT_PUBLIC_API_URL;
type Payment = {
  id: number; sale_id: number; payment_method: string; amount: number | string;
  status: string; reference_number?: string | null; expires_at?: string | null;
  paid_at?: string | null; created_at: string; refunded_amount: number;
  order?: { order_number?: string; sales_channel?: string; payment_status?: string; total_amount?: number | string };
};

function money(value: number | string | null | undefined) {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(Number(value || 0));
}
function date(value?: string | null) {
  return value ? new Date(value).toLocaleString("en-PH", {dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Manila"}) : "—";
}

export default function PaymentsPage() {
  const [page,setPage]=useState(0);
  const [rows, setRows] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [collectionPayment, setCollectionPayment] = useState<Payment | null>(null);
  const [referenceNumber, setReferenceNumber] = useState("");

  const load = useCallback(async () => {
    await Promise.resolve();
    setLoading(true); setLoadFailed(false); setError("");
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Your session has expired. Sign in again.");
      const response = await fetch(`${API}/payments/staff/transactions?limit=200`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || "Unable to load payments.");
      setRows(body.transactions || []);
    } catch (e) { setLoadFailed(true); setError(e instanceof Error ? e.message : "Unable to load payments."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const task = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(task);
  }, [load]);

  async function collect(payment: Payment, reference: string) {
    setBusy(payment.id); setError("");
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) throw new Error("Your session has expired. Sign in again.");
      const response = await fetch(`${API}/payments/${payment.id}/collect`, {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ reference_number: reference.trim() || null }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || "Payment collection failed.");
      setCollectionPayment(null);
      setReferenceNumber("");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Payment collection failed."); }
    finally { setBusy(null); }
  }

  const filtered = useMemo(() => rows.filter(p => {
    const text = `${p.id} ${p.sale_id} ${p.order?.order_number || ""} ${p.reference_number || ""}`.toLowerCase();
    return (statusFilter === "All" || p.status === statusFilter) && text.includes(query.toLowerCase());
  }), [rows, query, statusFilter]);

  const totalSuccessful = rows.filter(p => p.status === "Successful").reduce((s,p) => s + Number(p.amount), 0);
  const pending = rows.filter(p => p.status === "Pending").length;

  return <section className="space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold tracking-widest text-slate-500">FINANCE / TRANSACTIONS</p><h1 className="mt-1 text-2xl font-bold text-slate-900">Payments &amp; Refunds</h1><p className="mt-1 text-sm text-slate-500">Payment ledger, collection status, and recorded refunds.</p></div>
      <button onClick={() => void load()} disabled={loading} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60">{loading ? "Refreshing…" : "Refresh"}</button>
    </header>
    <div className="grid gap-3 sm:grid-cols-3">
      <article className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Successful payment value · loaded records</p><p className="mt-2 text-2xl font-bold">{loadFailed ? "Unavailable" : money(totalSuccessful)}</p></article>
      <article className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Pending payments · loaded records</p><p className="mt-2 text-2xl font-bold">{loadFailed ? "Unavailable" : pending}</p></article>
      <article className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Transactions returned</p><p className="mt-2 text-2xl font-bold">{loadFailed ? "Unavailable" : rows.length}</p></article>
    </div>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    <div className="flex flex-wrap gap-3 rounded-xl border bg-white p-3">
      <input value={query} onChange={e=>{setPage(0);setQuery(e.target.value)}} placeholder="Search order, sale, reference..." className="min-w-56 flex-1 rounded-lg border px-3 py-2 text-sm"/>
      <select value={statusFilter} onChange={e=>{setPage(0);setStatusFilter(e.target.value)}} className="rounded-lg border px-3 py-2 text-sm"><option>All</option><option>Pending</option><option>Successful</option><option>Failed</option><option>Expired</option></select>
    </div>
    <div className="overflow-hidden rounded-xl border bg-white">
      <div className="border-b px-4 py-3 font-semibold"><div className="ops-strip">Payment transactions · {filtered.length} matches<button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>{page+1}<button disabled={(page+1)*20>=filtered.length} onClick={()=>setPage(page+1)}>Next</button></div></div>
      {loading ? <p role="status" className="p-6 text-sm text-slate-500">Loading payment ledger…</p> : loadFailed ? <div className="p-6 text-sm text-red-700">Payment records could not be loaded. Use Refresh to try again.</div> : filtered.length === 0 ? <p className="p-6 text-sm text-slate-500">{query || statusFilter !== "All" ? "No payment transactions match these filters." : "No payment transactions have been recorded."}</p> :
      <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">Transaction</th><th className="px-4 py-3">Order / Sale</th><th className="px-4 py-3">Method</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Paid / Created</th><th className="px-4 py-3">Action</th></tr></thead>
        <tbody>{filtered.slice(page*20,page*20+20).map(p=><tr key={p.id} className="border-t">
          <td className="px-4 py-3 font-medium">#{p.id}<div className="text-xs text-slate-500">{p.reference_number || "No reference"}<details><summary>Timeline</summary>Created {date(p.created_at)}{p.paid_at&&<p>Paid {date(p.paid_at)}</p>}{p.expires_at&&<p>Expiry {date(p.expires_at)}</p>}<p>Order payment · {p.order?.payment_status||"Unavailable"}</p></details></div></td>
          <td className="px-4 py-3">{p.order?.order_number || `Sale #${p.sale_id}`}<div className="text-xs text-slate-500">{p.order?.sales_channel || "—"}</div></td>
          <td className="px-4 py-3">{p.payment_method}</td><td className="px-4 py-3 font-semibold">{money(p.amount)}</td>
          <td className="px-4 py-3"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs">{p.status}</span><div className="mt-1 text-xs text-slate-500">Refunded: {money(p.refunded_amount)}</div></td>
          <td className="px-4 py-3">{date(p.paid_at || p.created_at)}</td>
          <td className="px-4 py-3">{p.status === "Pending" && ["COD","Cash","Over-the-Counter"].includes(p.payment_method) ? <button disabled={busy===p.id} onClick={()=>{setReferenceNumber("");setCollectionPayment(p);}} className="rounded-lg bg-[#176b50] px-3 py-2 text-xs font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50">Record collection</button> : <span className="text-xs text-slate-400">—</span>}</td>
        </tr>)}</tbody>
      </table></div>}
    </div>
    <p className="text-xs leading-5 text-slate-500">Online payments in this project are simulated; no live payment provider is connected. This ledger displays recorded transactions, while staff-recorded collections and refunds follow their existing workflows.</p>
    {collectionPayment && <ManagerDialog title="Confirm funds received" widthClass="max-w-md" onClose={() => { if (busy !== collectionPayment.id) setCollectionPayment(null); }}>
      <form onSubmit={(event) => { event.preventDefault(); void collect(collectionPayment, referenceNumber); }}>
        <p className="text-xs font-bold tracking-[.14em] text-slate-500">PAYMENT COLLECTION</p>
        <p className="mt-2 text-sm leading-6 text-slate-600">Record {money(collectionPayment.amount)} collected for {collectionPayment.order?.order_number || `sale #${collectionPayment.sale_id}`}. Continue only after the customer’s payment has actually been received.</p>
        <label className="mt-5 block text-sm font-medium text-slate-700">Reference number <span className="font-normal text-slate-500">(optional)</span>
          <input autoFocus maxLength={120} value={referenceNumber} onChange={(event) => setReferenceNumber(event.target.value)} className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2.5" placeholder="Receipt or transaction reference" />
        </label>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button type="button" disabled={busy === collectionPayment.id} onClick={() => setCollectionPayment(null)} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50">Cancel</button>
          <button type="submit" disabled={busy === collectionPayment.id} className="rounded-lg bg-[#176b50] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50">{busy === collectionPayment.id ? "Saving…" : "Record funds received"}</button>
        </div>
      </form>
    </ManagerDialog>}
  </section>;
}
