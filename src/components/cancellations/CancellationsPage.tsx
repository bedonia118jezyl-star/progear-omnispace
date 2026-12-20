"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import ManagerDialog from "@/components/ui/ManagerDialog";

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
const date = (value?: string | null) => value ? new Date(value).toLocaleString("en-PH", {dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Manila"}) : "—";
const refundMethods = ["Cash", "Card", "E-wallet", "Bank Transfer", "QR Payment", "Over-the-Counter", "Other"];

export default function CancellationsPage({ permissions = [] }: { permissions?: string[] }) {
  const canView = permissions.includes("*") || permissions.includes("orders.cancellations.view");
  const [rows, setRows] = useState<Cancellation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [filter, setFilter] = useState("All");
  const [query, setQuery] = useState("");
  const [decisionDialog, setDecisionDialog] = useState<{id:number; approve:boolean} | null>(null);
  const [decisionNotes, setDecisionNotes] = useState("");
  const [refundMethod, setRefundMethod] = useState("");
  const [refundDialog, setRefundDialog] = useState<Refund | null>(null);
  const [refundReference, setRefundReference] = useState("");
  const [refundConfirmed, setRefundConfirmed] = useState(false);
  const canProcess = permissions.includes("*") || permissions.includes("orders.cancellations.process");
  const canRefund = permissions.includes("*") || permissions.includes("orders.cancellations.refund");

  const load = useCallback(async () => {
    await Promise.resolve();
    if (!canView) { setRows([]); setLoading(false); return; }
    setLoading(true);
    setLoadFailed(false);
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
      setLoadFailed(true);
      setError(err instanceof Error ? err.message : "Unable to load cancellation requests.");
    } finally {
      setLoading(false);
    }
  }, [canView]);

  useEffect(() => {
    const task = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(task);
  }, [load]);

  function openDecision(id: number, approve: boolean) {
    setError("");
    setDecisionNotes("");
    setRefundMethod("");
    setDecisionDialog({ id, approve });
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
      setDecisionDialog(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to process cancellation.");
    } finally {
      setBusy(null);
    }
  }

  async function completeRefund(refund: Refund, reference: string) {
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
        body: JSON.stringify({ reference_number: reference.trim() || null }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || "Unable to record refund completion.");
      setRefundDialog(null);
      setRefundReference("");
      setRefundConfirmed(false);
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
        <button onClick={() => void load()} disabled={loading} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60">{loading ? "Refreshing…" : "Refresh"}</button>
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
      {loading ? <p role="status" className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500">Loading cancellation requests…</p>
        : loadFailed ? <div className="rounded-xl border border-red-200 bg-red-50 p-8 text-center text-sm text-red-700">Cancellation requests could not be loaded. Refresh to try again.</div>
        : filtered.length === 0 ? <p className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500">{filter !== "All" || query.trim() ? "No cancellation requests match these filters." : "No cancellation requests have been submitted."}</p>
        : <div className="space-y-3">{filtered.map((row) => (
          <article key={row.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><div className="flex flex-wrap items-center gap-2"><h3 className="font-bold text-slate-900">Cancellation #{row.id}</h3><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold">{row.status}</span></div><p className="mt-1 text-sm text-slate-600">Order / sale ID: <strong>#{row.sale_id}</strong> · Requested {date(row.requested_at)}</p></div>
              <div className="text-right text-xs text-slate-500">Customer ID: {row.requested_by_customer_id ?? "—"}<br />Processed: {date(row.processed_at)}</div>
            </div>
            <div className="mt-3 rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Customer reason</p><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{row.reason}</p></div>
            {row.notes && <p className="mt-3 text-sm text-slate-600">Staff notes: {row.notes}</p>}
            {row.refunds && row.refunds.length > 0 && <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm"><thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Refund</th><th>Amount</th><th>Method</th><th>Status</th><th>Reference</th><th /></tr></thead><tbody>{row.refunds.map((refund) => <tr key={refund.id} className="border-t"><td className="py-2">#{refund.id}</td><td>{money(refund.amount)}</td><td>{refund.refund_method}</td><td>{refund.status}</td><td>{refund.reference_number || "—"}</td><td className="text-right">{refund.status === "Pending" && canRefund && <button disabled={busy === refund.id} onClick={() => { setRefundReference(""); setRefundConfirmed(false); setRefundDialog(refund); }} className="rounded-lg bg-[#176b50] px-3 py-2 text-xs font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50">Record refund issued</button>}</td></tr>)}</tbody></table></div>}
            {row.status === "Pending" && canProcess && <div className="mt-4 flex flex-wrap justify-end gap-2"><button disabled={busy === row.id} onClick={() => openDecision(row.id, false)} className="rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-50">Reject request</button><button disabled={busy === row.id} onClick={() => openDecision(row.id, true)} className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50">Approve cancellation</button></div>}
          </article>
        ))}</div>}
      <p className="text-xs text-slate-500">Only record a refund as complete after the money has actually been returned to the customer. Approving a paid-order cancellation creates pending refund records; it does not issue the payment itself.</p>
      {decisionDialog && <ManagerDialog title={decisionDialog.approve ? "Approve cancellation request?" : "Reject cancellation request?"} widthClass="max-w-lg" onClose={() => { if (busy !== decisionDialog.id) setDecisionDialog(null); }}>
        <p className="text-sm leading-6 text-slate-600">Cancellation #{decisionDialog.id}. {decisionDialog.approve ? "Approval updates the order and releases its active reservations; a refund is still a separate action." : "Add an internal reason for the decision. The note is not a customer-facing message."}</p>
        {decisionDialog.approve ? <label className="mt-5 block text-sm font-medium text-slate-700">Refund method <span className="font-normal text-slate-500">(required for paid orders)</span>
          <select value={refundMethod} onChange={(event) => setRefundMethod(event.target.value)} className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2.5"><option value="">Select a method, or leave blank only for an unpaid order</option>{refundMethods.map((method) => <option key={method}>{method}</option>)}</select>
        </label> : <label className="mt-5 block text-sm font-medium text-slate-700">Internal rejection reason
          <textarea required maxLength={1000} rows={4} value={decisionNotes} onChange={(event) => setDecisionNotes(event.target.value)} className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2.5" placeholder="Explain why this request is rejected" />
        </label>}
        <div className="mt-6 flex justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" disabled={busy === decisionDialog.id} onClick={() => setDecisionDialog(null)} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50">Cancel</button><button type="button" disabled={busy === decisionDialog.id || (!decisionDialog.approve && !decisionNotes.trim()) || (decisionDialog.approve && refundMethod !== "" && !refundMethods.includes(refundMethod))} onClick={() => void submitDecision(decisionDialog.id, decisionDialog.approve, refundMethod || undefined, decisionNotes.trim() || undefined)} className={`${decisionDialog.approve ? "bg-[#176b50] hover:bg-[#104c3b]" : "bg-red-700 hover:bg-red-800"} rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50`}>{busy === decisionDialog.id ? "Saving…" : decisionDialog.approve ? "Approve cancellation" : "Reject request"}</button></div>
      </ManagerDialog>}
      {refundDialog && <ManagerDialog title="Confirm refund was issued" widthClass="max-w-lg" onClose={() => { if (busy !== refundDialog.id) setRefundDialog(null); }}>
        <p className="text-sm leading-6 text-slate-600">This records a refund of {money(refundDialog.amount)} as complete. Continue only after the customer has actually received the refund.</p>
        <label className="mt-5 block text-sm font-medium text-slate-700">Refund reference <span className="font-normal text-slate-500">(optional)</span><input maxLength={255} value={refundReference} onChange={(event) => setRefundReference(event.target.value)} className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2.5" placeholder="Bank, card, or receipt reference" /></label>
        <label className="mt-4 flex items-start gap-3 text-sm leading-5 text-slate-700"><input type="checkbox" checked={refundConfirmed} onChange={(event) => setRefundConfirmed(event.target.checked)} className="mt-1 size-4 accent-emerald-700" />I confirm this refund has already been issued to the customer.</label>
        <div className="mt-6 flex justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" disabled={busy === refundDialog.id} onClick={() => setRefundDialog(null)} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50">Cancel</button><button type="button" disabled={busy === refundDialog.id || !refundConfirmed} onClick={() => void completeRefund(refundDialog, refundReference)} className="rounded-lg bg-[#176b50] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:cursor-not-allowed disabled:opacity-50">{busy === refundDialog.id ? "Saving…" : "Record completed refund"}</button></div>
      </ManagerDialog>}
    </section>
  );
}
