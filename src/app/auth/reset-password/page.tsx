"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { FormEvent, useEffect, useRef, useState } from "react";

const input = "block w-full rounded-lg border border-slate-400 p-3 mt-1";
const button = "w-full rounded-lg bg-emerald-900 p-3 font-semibold text-white disabled:opacity-50";
const invalid = "This link is invalid, expired or already used. Request a fresh email and open only the newest link.";
const api = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");

function recoveryClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key || process.env.NEXT_PUBLIC_PROGEAR_ENV !== "staging" ||
      new URL(url).origin !== "https://wdhtqcsfprttjfidvyzq.supabase.co") return null;
  // Never read or overwrite the portal's staff/customer session.
  return createClient(url, key, { auth: {
    persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
    storageKey: "progear-recovery-only"
  }});
}

export default function ResetPasswordPage() {
  const client = useRef<SupabaseClient | null>(null);
  const callback = useRef<URLSearchParams | null>(null);
  const [step, setStep] = useState<"loading"|"request"|"verify"|"update"|"done">("loading");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [factor, setFactor] = useState("");
  const [identity, setIdentity] = useState("");

  useEffect(() => {
    if (callback.current) return;
    const params = new URLSearchParams(location.hash.slice(1));
    for (const [key, value] of new URLSearchParams(location.search)) {
      if (!params.has(key)) params.set(key, value);
    }
    history.replaceState(history.state, "", location.pathname);
    callback.current = params;
    client.current = recoveryClient();
    queueMicrotask(() => {
    const code = params.get("error_code");
    if (code || params.has("error") || params.has("error_description")) {
      setError(code === "otp_expired" ? invalid : "The email provider rejected this link. Request a new email.");
    } else if (params.get("type") === "recovery" &&
        (params.get("token_hash") || (params.get("access_token") && params.get("refresh_token")))) {
      setStep("verify");
      return;
    } else if (params.has("code")) {
      setError("This older link needs its original browser verification key. Request a new recovery email here.");
    } else {
      setNotice("Open the link in your newest recovery email or request one below.");
    }
    setStep("request");
    });
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const auth = client.current?.auth;
    const params = callback.current;
    setError(""); setNotice("");
    if (!auth || !params || !api) {
      setError("Recovery configuration is unavailable. Contact the ProGear administrator.");
      return;
    }
    setBusy(true);
    try {
      if (step === "request") {
        const response = await fetch(api + "/auth/password-recovery", {
          method: "POST", headers: {"Content-Type":"application/json"},
          body: JSON.stringify({email: String(form.get("email")).trim()})
        });
        if (!response.ok) {
          setError(response.status === 429 ? "Too many requests. Please wait before retrying." :
            response.status === 422 ? "Enter a valid email address." : "Could not request recovery. Try again shortly.");
          return;
        }
        setNotice("If eligible, you will receive a new link. Check spam and use only the latest email.");
      } else if (step === "verify") {
        // Explicit interaction prevents a mail preview GET spending the token.
        const hash = params.get("token_hash");
        const result = hash ? await auth.verifyOtp({type:"recovery", token_hash:hash}) :
          await auth.setSession({access_token:params.get("access_token")!, refresh_token:params.get("refresh_token")!});
        if (result.error || !result.data.session) {
          if (result.error && (result.error.status === 0 || (result.error.status ?? 500) >= 500 || result.error.status === 429)) {
            setError("Verification temporarily unavailable. Wait a moment and try again.");
            return;
          }
          setError(invalid); setStep("request"); return;
        }
        callback.current = new URLSearchParams();
        const user = result.data.session.user;
        setIdentity(user.email || "");
        const verified = user.factors?.filter(f => f.status === "verified") || [];
        const totp = verified.find(f => f.factor_type === "totp");
        if (verified.length && !totp) {
          setError("Contact your administrator for help with your enrolled authentication method.");
          setStep("request"); return;
        }
        setFactor(totp?.id || "");
        setStep("update");
      } else if (step === "update") {
        const password = String(form.get("password"));
        if (password !== form.get("confirm")) { setError("The passwords do not match."); return; }
        if (factor) {
          const challenge = await auth.mfa.challengeAndVerify({factorId:factor, code:String(form.get("otp")).trim()});
          if (challenge.error) {
            setError("Authenticator verification failed. Try a current code or request a new link."); return;
          }
          setFactor("");
        }
        const result = await auth.updateUser({password});
        if (result.error) {
          if (result.error.status === 401 || result.error.code === "session_not_found") {
            setError("Your recovery session ended. Request another link."); setStep("request");
          } else setError(result.error.message);
          return;
        }
        setStep("done");
        client.current = null;
        await auth.signOut({scope:"local"}).catch(() => undefined);
      }
    } catch {
      setError("Could not reach the recovery service. Check your connection and try again.");
    } finally { setBusy(false); }
  }

  return <main className="min-h-screen bg-slate-50 px-4 py-16 text-slate-900">
    <section className="mx-auto max-w-md space-y-5 rounded-2xl bg-white p-7 shadow">
      <strong className="text-emerald-900">PROGEAR PH</strong>
      <h1 className="text-2xl font-bold">Reset your password</h1>
      {error && <p role="alert" className="text-red-800">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {step === "loading" ? <p>Checking link…</p> : step === "done" ?
        <p role="status">Password updated. Sign in with your new password. If another account is open, sign out of it first.</p> :
        <form key={step} onSubmit={submit} className="space-y-4">
          {step === "request" ? <>
            <label className="block">Registered email<input className={input} required name="email" type="email" autoComplete="email"/></label>
            <p className="text-sm">Customers and active administrators can request a link here. Managers and other staff must ask their administrator to send a new link.</p>
          </> : step === "verify" ? <p>Continue only if you requested this password reset. This link can be used once.</p> : <>
            <p>Updating {identity}</p>
            <label className="block">New password (at least 12 characters)<input className={input} required type="password" name="password" minLength={12} autoComplete="new-password"/></label>
            <label className="block">Confirm password<input className={input} required type="password" name="confirm" minLength={12} autoComplete="new-password"/></label>
            {factor && <label className="block">Authenticator code<input className={input} required name="otp" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code"/></label>}
          </>}
          <button className={button} disabled={busy}>{busy ? "Please wait…" : step === "request" ? "Send a new reset link" : step === "verify" ? "Continue to password reset" : "Update password"}</button>
          {step !== "request" && <button type="button" disabled={busy} className="underline" onClick={() => {
            setError(""); setStep("request"); callback.current = new URLSearchParams();
          }}>Request another link</button>}
        </form>}
      <div className="flex justify-between text-sm font-semibold text-emerald-900 underline"><a href="/customer">Customer sign-in</a><a href="/managerial">Staff sign-in</a></div>
    </section>
  </main>;
}

