"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";

// Capture recovery even when the SDK processes the link before React mounts.
let recoveryUser: string | undefined;
if (typeof window !== "undefined" && window.location.pathname === "/auth/reset-password") {
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") recoveryUser = session?.user.id;
    else if (event === "SIGNED_OUT" || session?.user.id !== recoveryUser) recoveryUser = undefined;
  });
}

export default function ResetPasswordPage() {
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const valid = !!session && (event === "PASSWORD_RECOVERY" || session.user.id === recoveryUser);
      setHasSession(valid);
      if (event !== "SIGNED_OUT") setError(valid ? "" : "This reset link is missing or expired. Request a new one from the sign-in page.");
      setReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    setSaving(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session || data.session.user.id !== recoveryUser) throw new Error("Request a new reset link.");
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      recoveryUser = undefined;
      setPassword(""); setConfirmPassword(""); setComplete(true);
      const { error: logoutError } = await supabase.auth.signOut({ scope: "local" });
      if (logoutError) setError("Password updated. Please sign out manually.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to update your password.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-700">ProGear account</p>
        <h1 className="mt-3 text-2xl font-bold text-slate-900">Reset your password</h1>
        {error && <div role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
        {ready && !complete && !hasSession && <Link href="/customer?account=1">Return to customer sign-in</Link>}
        {complete ? (
          <div className="mt-5 space-y-4 text-sm text-slate-600">
            <p>Your password has been updated.</p>
            <div className="flex flex-wrap gap-3"><Link className="font-semibold text-blue-700 underline" href="/customer?account=1">Customer sign-in</Link><Link className="font-semibold text-blue-700 underline" href="/managerial">Open staff sign-in</Link></div>
          </div>
        ) : ready && hasSession && (
          <form onSubmit={updatePassword} className="mt-6 space-y-4">
            <label className="block text-sm font-medium text-slate-700">New password (at least 12 characters)<input required minLength={12} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" /></label>
            <label className="block text-sm font-medium text-slate-700">Confirm password<input required minLength={12} type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" /></label>
            <button disabled={saving} type="submit" className="w-full rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60">{saving ? "Updating…" : "Update password"}</button>
          </form>
        )}
      </section>
    </main>
  );
}
