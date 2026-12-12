"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";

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
  return value ? new Date(value).toLocaleString() : "—";
}

export default function PaymentsPage() {
  const [rows, setRows] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");

  const load = useCallback(async () => {
    setLoading(true); setError("");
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
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load payments."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function collect(payment: Payment) {
    const reference = window.prompt("Reference number (optional):") || null;
    if (!window.confirm(`Record collection of ${money(payment.amount)} for ${payment.order?.order_number || `sale #${payment.sale_id}`}?`)) return;
    setBusy(payment.id); setError("");
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch(`${API}/payments/${payment.id}/collect`, {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ reference_number: reference }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || "Payment collection failed.");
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
      <button onClick={() => void load()} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50">Refresh</button>
    </header>
    <div className="grid gap-3 sm:grid-cols-3">
      <article className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Successful payments loaded</p><p className="mt-2 text-2xl font-bold">{money(totalSuccessful)}</p></article>
      <article className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Pending transactions</p><p className="mt-2 text-2xl font-bold">{pending}</p></article>
      <article className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Transactions loaded</p><p className="mt-2 text-2xl font-bold">{rows.length}</p></article>
    </div>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    <div className="flex flex-wrap gap-3 rounded-xl border bg-white p-3">
      <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search order, sale, reference..." className="min-w-56 flex-1 rounded-lg border px-3 py-2 text-sm"/>
      <select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} className="rounded-lg border px-3 py-2 text-sm"><option>All</option><option>Pending</option><option>Successful</option><option>Failed</option><option>Expired</option></select>
    </div>
    <div className="overflow-hidden rounded-xl border bg-white">
      <div className="border-b px-4 py-3 font-semibold">Payment transactions</div>
      {loading ? <p className="p-6 text-sm text-slate-500">Loading payment ledger…</p> : filtered.length === 0 ? <p className="p-6 text-sm text-slate-500">No payment transactions match this view.</p> :
      <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">Transaction</th><th className="px-4 py-3">Order / Sale</th><th className="px-4 py-3">Method</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Paid / Created</th><th className="px-4 py-3">Action</th></tr></thead>
        <tbody>{filtered.map(p=><tr key={p.id} className="border-t">
          <td className="px-4 py-3 font-medium">#{p.id}<div className="text-xs text-slate-500">{p.reference_number || "No reference"}</div></td>
          <td className="px-4 py-3">{p.order?.order_number || `Sale #${p.sale_id}`}<div className="text-xs text-slate-500">{p.order?.sales_channel || "—"}</div></td>
          <td className="px-4 py-3">{p.payment_method}</td><td className="px-4 py-3 font-semibold">{money(p.amount)}</td>
          <td className="px-4 py-3"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs">{p.status}</span><div className="mt-1 text-xs text-slate-500">Refunded: {money(p.refunded_amount)}</div></td>
          <td className="px-4 py-3">{date(p.paid_at || p.created_at)}</td>
          <td className="px-4 py-3">{p.status === "Pending" && ["COD","Cash","Over-the-Counter"].includes(p.payment_method) ? <button disabled={busy===p.id} onClick={()=>void collect(p)} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{busy===p.id?"Saving…":"Record collection"}</button> : <span className="text-xs text-slate-400">—</span>}</td>
        </tr>)}</tbody>
      </table></div>}
    </div>
    <p className="text-xs text-slate-500">This ledger displays recorded transactions. Online payment confirmation is handled by the payment provider integration; this page does not simulate real payment success.</p>
  </section>;
}
