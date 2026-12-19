"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";

type Review = {
  id: number;
  customer_id: number;
  product_id: number;
  rating: number;
  review_text: string | null;
  created_at: string;
};

const API_URL = process.env.NEXT_PUBLIC_API_URL;

export default function ReviewsPage({ permissions = [] }: { permissions?: string[] }) {
  const canView = permissions.includes("*") || permissions.includes("reviews.view");
  const canModerate = permissions.includes("*") || permissions.includes("reviews.moderate");
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const headers = useCallback(async () => {
    const { data: { session }, error: authError } = await supabase.auth.getSession();
    if (authError) throw authError;
    if (!session?.access_token) throw new Error("Your session has expired. Sign in again.");
    return { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" };
  }, []);

  const load = useCallback(async () => {
    await Promise.resolve();
    if (!canView || !API_URL) {
      setReviews([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${API_URL}/reviews/staff/pending`, { headers: await headers(), cache: "no-store" });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.detail || "Unable to load pending reviews.");
      setReviews(Array.isArray(result?.items) ? result.items : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load pending reviews.");
    } finally {
      setLoading(false);
    }
  }, [canView, headers]);

  useEffect(() => {
    const task = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(task);
  }, [load]);

  async function moderate(review: Review, status: "Approved" | "Rejected") {
    if (!canModerate || !API_URL) return;
    setBusyId(review.id);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${API_URL}/reviews/staff/${review.id}/moderation`, {
        method: "PATCH",
        headers: await headers(),
        body: JSON.stringify({ status }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.detail || "Unable to update this review.");
      setReviews((current) => current.filter((item) => item.id !== review.id));
      setNotice(`Review #${review.id} ${status.toLowerCase()}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update this review.");
    } finally {
      setBusyId(null);
    }
  }

  if (!canView) return <section className="rounded-xl border bg-white p-6 text-sm text-slate-600">Your role does not have permission to review product feedback.</section>;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-widest text-slate-500">CUSTOMER FEEDBACK</p>
          <h2 className="mt-1 text-2xl font-bold text-slate-900">Reviews & Moderation</h2>
          <p className="mt-1 text-sm text-slate-500">Review customer feedback before it appears on product pages.</p>
        </div>
        <button type="button" onClick={() => void load()} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Refresh</button>
      </header>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
      <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">Pending reviews <strong className="ml-2 text-slate-900">{reviews.length}</strong></div>

      {loading ? <div className="rounded-xl border bg-white p-10 text-center text-sm text-slate-500">Loading reviews…</div>
        : reviews.length === 0 ? <div className="rounded-xl border bg-white p-10 text-center"><p className="font-semibold text-slate-800">No reviews awaiting moderation</p><p className="mt-1 text-sm text-slate-500">New customer submissions will appear here.</p></div>
          : <div className="space-y-3">{reviews.map((review) => (
            <article key={review.id} className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><p className="font-semibold text-slate-900">Product #{review.product_id} <span className="font-normal text-slate-500">· Customer #{review.customer_id}</span></p><p className="mt-1 text-amber-600" aria-label={`${review.rating} out of 5 stars`}>{"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}</p></div>
                <time className="text-xs text-slate-500" dateTime={review.created_at}>{new Date(review.created_at).toLocaleDateString("en-PH", { dateStyle: "medium" })}</time>
              </div>
              <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-slate-700">{review.review_text?.trim() || "No written comment."}</p>
              {canModerate && <div className="mt-4 flex justify-end gap-2"><button type="button" disabled={busyId === review.id} onClick={() => void moderate(review, "Rejected")} className="rounded-lg border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700 disabled:opacity-50">Reject</button><button type="button" disabled={busyId === review.id} onClick={() => void moderate(review, "Approved")} className="rounded-lg bg-[#176b50] px-4 py-2 text-sm font-semibold text-white hover:bg-[#104c3b] disabled:opacity-50">{busyId === review.id ? "Saving…" : "Approve"}</button></div>}
            </article>
          ))}</div>}
    </div>
  );
}
