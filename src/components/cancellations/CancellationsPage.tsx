"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";

const API = process.env.NEXT_PUBLIC_API_URL;
type Refund = {
  id: number;
  amount: number | string;
  refund_method: string;
  status: "Pending" | "Successful" | "Failed";
  reference_number?: string | null;
  notes?: string | null;
  created_at?: string;
};
type Cancellation = {
  id: number;
  sale_id: number;
  requested_by_customer_id?: number | null;
  reason: string;
  status: "Pending" | "Approved" | "Rejected" | "Completed";
  processed_by?: number | null;
  requested_at: string;
  processed_at?: string | null;
  notes?: string | null;
  refunds?: Refund[];
};
const money = (value: number | string | undefined) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(Number(value || 0));
const date = (value?: string | null) => value ? new Date(value).toLocaleString() : "—";
const refundMethods = ["Cash", "Card", "E-wallet", "Bank Transfer", "QR Payment", "Over-the-Counter", "Other"];

export default function CancellationsPage({ permissions = [] }: { permissions?: string[] }) {
  const canView = permissions.includes("*") || permissions.includes("orders.cancellations.view");
  const [rows, setRows] = useState<Cancellation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [filter, setFilter] = useState("All");
  const [query, setQuery] = useState("");
  const canProcess = permissions.includes("*") || permissions.includes("orders.cancellations.process");
  const canRefund = permissions.includes("*") || permissions.includes("orders.cancellations.refund");

  const load = useCallback(async () => {
    if (!canView) { setRows([]); setLoading(false); return; }
    setLoading(true);
    setError("");
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch(`${API}/cancellations/`, {
        headers: { Authorization: `Bearer ${data.session?.access_token}` },
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || "Unable to load cancellation requests.");
      setRows(body.cancellations || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load cancellation requests.");
    } finally {
      setLoading(false);
    }
  }, [canView]);

  useEffect(() => { void load(); }, [load]);

  async function processRequest(id: number, approve: boolean) {
    let refund_method: string | undefined;
    if (approve) {
      const selected = window.prompt(
        `Refund method for paid orders (${refundMethods.join(", ")}). Leave blank only for unpaid orders:`
      );
      refund_method = selected?.trim() || undefined;
      if (selected && !refundMethods.includes(selected.trim())) {
        window.alert("Please enter one of the listed refund methods exactly.");
        return;
      }
      if (!window.confirm("Approve this cancellation request? This updates the order and releases its active reservations.")) return;
    } else {
      const notes = window.prompt("Reason or notes for rejecting this cancellation:");
      if (notes === null || !notes.trim()) return;
      await submitDecision(id, false, undefined, notes.trim());
      return;
    }
    await submitDecision(id, true, refund_method, undefined);
  }

  async function submitDecision(id: number, approve: boolean, refund_method?: string, notes?: string) {
    setBusy(id);
    setError("");
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch(`${API}/cancellations/${id}/process`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session?.access_token}`,
        },
        body: JSON.stringify({ approve, refund_method, notes }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || "Unable to process cancellation.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to process cancellation.");
    } finally {
      setBusy(null);
    }
  }

  async function completeRefund(refund: Refund) {
    const reference_number = window.prompt("Enter the actual refund transaction/reference number (optional):") || "";
    if (!window.confirm(`Confirm that refund ${refund.id} for ${money(refund.amount)} has already been issued?`)) return;
    setBusy(refund.id);
    setError("");
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch(`${API}/cancellations/refunds/${refund.id}/complete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session?.access_token}`,
        },
        body: JSON.stringify({ reference_number: reference_number.trim() || null }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || "Unable to record refund completion.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to record refund completion.");
    } finally {
      setBusy(null);
    }
  }

  const filtered = useMemo(() => rows.filter((row) => {
    const matchesStatus = filter === "All" || row.status === filter;
    const term = query.trim().toLowerCase();
    const matchesQuery = !term || [row.id, row.sale_id, row.reason, row.status].some((value) => String(value ?? "").toLowerCase().includes(term));
    return matchesStatus && matchesQuery;
  }), [rows, filter, query]);

  const pending = rows.filter((row) => row.status === "Pending").length;
  const awaitingRefund = rows.reduce((sum, row) => sum + (row.refunds || []).filter((refund) => refund.status === "Pending").length, 0);

  if (!canView) return <section className="rounded-xl border bg-white p-6 text-sm text-slate-600">Your role does not have permission to view cancellation requests.</section>;

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><div className="text-xs font-bold tracking-[.16em] text-slate-500">ORDER MANAGEMENT</div><h2 className="mt-1 text-2xl font-bold text-slate-900">Order cancellations</h2><p className="mt-1 text-sm text-slate-500">Review customer requests, process decisions, and record completed refunds.</p></div>
        <button onClick={() => void load()} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50">Refresh</button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-white p-4"><p className="text-xs font-semibold text-slate-500">TOTAL REQUESTS</p><p className="mt-2 text-2xl font-bold">{rows.length}</p></div>
        <div className="rounded-xl border bg-white p-4"><p className="text-xs font-semibold text-slate-500">PENDING DECISIONS</p><p className="mt-2 text-2xl font-bold">{pending}</p></div>
        <div className="rounded-xl border bg-white p-4"><p className="text-xs font-semibold text-slate-500">REFUNDS AWAITING COMPLETION</p><p className="mt-2 text-2xl font-bold">{awaitingRefund}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search cancellation, order, or reason" className="min-w-56 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        <select value={filter} onChange={(event) => setFilter(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
          {["All", "Pending", "Approved", "Rejected", "Completed"].map((status) => <option key={status}>{status}</option>)}
        </select>
      </div>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {loading ? <p className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500">Loading cancellation requests…</p>
        : filtered.length === 0 ? <p className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500">No cancellation requests found.</p>
        : <div className="space-y-3">{filtered.map((row) => (
          <article key={row.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><div className="flex flex-wrap items-center gap-2"><h3 className="font-bold text-slate-900">Cancellation #{row.id}</h3><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold">{row.status}</span></div><p className="mt-1 text-sm text-slate-600">Order / sale ID: <strong>#{row.sale_id}</strong> · Requested {date(row.requested_at)}</p></div>
              <div className="text-right text-xs text-slate-500">Customer ID: {row.requested_by_customer_id ?? "—"}<br />Processed: {date(row.processed_at)}</div>
            </div>
            <div className="mt-3 rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Customer reason</p><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{row.reason}</p></div>
            {row.notes && <p className="mt-3 text-sm text-slate-600">Staff notes: {row.notes}</p>}
            {row.refunds && row.refunds.length > 0 && <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm"><thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Refund</th><th>Amount</th><th>Method</th><th>Status</th><th>Reference</th><th /></tr></thead><tbody>{row.refunds.map((refund) => <tr key={refund.id} className="border-t"><td className="py-2">#{refund.id}</td><td>{money(refund.amount)}</td><td>{refund.refund_method}</td><td>{refund.status}</td><td>{refund.reference_number || "—"}</td><td className="text-right">{refund.status === "Pending" && canRefund && <button disabled={busy === refund.id} onClick={() => void completeRefund(refund)} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{busy === refund.id ? "Saving…" : "Record refund issued"}</button>}</td></tr>)}</tbody></table></div>}
            {row.status === "Pending" && canProcess && <div className="mt-4 flex flex-wrap justify-end gap-2"><button disabled={busy === row.id} onClick={() => void processRequest(row.id, false)} className="rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-50">Reject request</button><button disabled={busy === row.id} onClick={() => void processRequest(row.id, true)} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy === row.id ? "Saving…" : "Approve cancellation"}</button></div>}
          </article>
        ))}</div>}
      <p className="text-xs text-slate-500">Only record a refund as complete after the money has actually been returned to the customer. Approving a paid-order cancellation creates pending refund records; it does not issue the payment itself.</p>
    </section>
  );
}
