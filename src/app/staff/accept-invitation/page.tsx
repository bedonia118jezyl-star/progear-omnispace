"use client";

import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

export default function AcceptStaffInvitationPage() {
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      if (sessionError) setError(sessionError.message);
      else if (!data.session) setError("Open this page using the invitation link sent to your work email.");
      setReady(true);
    });
    return () => { active = false; };
  }, []);

  async function completeInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    if (!API_URL) {
      setError("The staff service is not configured. Contact a ProGear Admin.");
      return;
    }

    setSaving(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;

      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Your invitation session expired. Open the invitation email again.");

      const response = await fetch(`${API_URL}/staff/activate-invitation`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.detail || "The staff invitation could not be activated.");

      setMessage("Your ProGear staff account is ready. Opening the staff portal…");
      window.location.assign("/managerial");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to complete staff onboarding.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-700">ProGear staff</p>
        <h1 className="mt-3 text-2xl font-bold text-slate-900">Set up your account</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">Choose a password of at least 12 characters to finish accepting your staff invitation. A ProGear Admin must have invited you.</p>

        {error && <div role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
        {message && <div role="status" className="mt-5 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{message}</div>}

        {ready && !error && (
          <form onSubmit={completeInvitation} className="mt-6 space-y-4">
            <label className="block text-sm font-medium text-slate-700">
              New password
              <input required minLength={12} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Confirm password
              <input required minLength={12} type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
            </label>
            <button disabled={saving} type="submit" className="w-full rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60">{saving ? "Finishing setup…" : "Set password and continue"}</button>
          </form>
        )}

        <p className="mt-6 text-xs leading-5 text-slate-500">If this invitation was unexpected or no longer works, contact your ProGear Admin. Never share your password.</p>
      </section>
    </main>
  );
}
