
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { supabase } from "../../lib/supabase";
import ManagerialApp from "../managerial/ManagerialApp";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

type AuthStatus = "loading" | "signed_out" | "checking" | "authenticated" | "mfa_required";
type MfaMode = "enroll" | "challenge";

type StaffUser = {
  user_id: string;
  staff_id: number;
  account_type: "staff";
  role: "Admin" | "Manager" | "Inventory Staff" | "Sales Staff";
  name: string;
  email: string;
  permissions: string[];
  mfa_required?: boolean;
};

export default function AuthGate() {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [staffUser, setStaffUser] = useState<StaffUser | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [mfaMode, setMfaMode] = useState<MfaMode | null>(null);
  const [pendingStaff, setPendingStaff] = useState<StaffUser | null>(null);
  const [factorId, setFactorId] = useState("");
  const [qrCode, setQrCode] = useState("");
  const [totpSecret, setTotpSecret] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);

  useEffect(() => {
    let active = true;

    async function validateSession(accessToken: string | undefined) {
      if (!accessToken) {
        if (active) setStatus("signed_out");
        return;
      }

      if (!API_URL) {
        if (active) {
          setError("API URL is not configured.");
          setStatus("signed_out");
        }
        return;
      }

      if (active) {
        setStatus("checking");
        setError("");
      }

      try {
        const response = await fetch(`${API_URL}/auth/me`, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });

        if (!response.ok) {
          const result = await response.json();
          throw new Error(
            result.detail || "Unable to verify staff access."
          );
        }

        const staff = (await response.json()) as StaffUser;

        if (staff.mfa_required) {
          const { data: assurance, error: assuranceError } =
            await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
          if (assuranceError) throw assuranceError;

          if (assurance.currentLevel !== "aal2") {
            const { data: factors, error: factorsError } =
              await supabase.auth.mfa.listFactors();
            if (factorsError) throw factorsError;

            const verifiedTotp = factors.totp.find(
              (factor) => factor.status === "verified"
            );
            setPendingStaff(staff);
            if (verifiedTotp) {
              setFactorId(verifiedTotp.id);
              setMfaMode("challenge");
            } else {
              setMfaMode("enroll");
            }
            if (active) setStatus("mfa_required");
            return;
          }
        }

        if (active) {
          setPendingStaff(null);
          setMfaMode(null);
          setStaffUser(staff);
          setStatus("authenticated");
        }
      } catch (err) {
        await supabase.auth.signOut();

        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Authentication verification failed."
          );
          setStatus("signed_out");
        }
      }
    }

    supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        if (active) {
          setError(error.message);
          setStatus("signed_out");
        }
        return;
      }

      validateSession(data.session?.access_token);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        if (active) setStatus("signed_out");
        return;
      }

      if (
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        event === "INITIAL_SESSION"
      ) {
        validateSession(session?.access_token);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function handleLogin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) throw error;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Login failed."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function beginMfaEnrollment() {
    setError("");
    setMfaBusy(true);
    try {
      const { data: existingFactors, error: listError } =
        await supabase.auth.mfa.listFactors();
      if (listError) throw listError;

      const interruptedSetup = existingFactors.all.find(
        (factor) =>
          factor.status === "unverified" &&
          factor.friendly_name === "ProGear staff portal"
      );
      if (interruptedSetup) {
        const { error: removeError } = await supabase.auth.mfa.unenroll({
          factorId: interruptedSetup.id,
        });
        if (removeError) throw removeError;
      }

      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "ProGear staff portal",
      });
      if (enrollError) throw enrollError;

      setFactorId(data.id);
      setQrCode(data.totp.qr_code);
      setTotpSecret(data.totp.secret);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start MFA setup.");
    } finally {
      setMfaBusy(false);
    }
  }

  async function verifyMfa(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!factorId) {
      setError("Start authenticator setup before verifying your code.");
      return;
    }

    setError("");
    setMfaBusy(true);
    try {
      const { data: freshChallenge, error: challengeError } =
        await supabase.auth.mfa.challenge({ factorId });
      if (challengeError) throw challengeError;

      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: freshChallenge.id,
        code: verificationCode.trim(),
      });
      if (verifyError) throw verifyError;

      const { data: sessionData, error: sessionError } =
        await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (sessionData.session?.access_token) {
        await validateCurrentSession(sessionData.session.access_token);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "MFA verification failed.");
    } finally {
      setMfaBusy(false);
    }
  }

  async function validateCurrentSession(accessToken: string) {
    if (!API_URL) throw new Error("API URL is not configured.");
    const response = await fetch(`${API_URL}/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      const result = await response.json();
      throw new Error(result.detail || "Unable to verify staff access.");
    }
    const staff = (await response.json()) as StaffUser;
    const { data: assurance, error: assuranceError } =
      await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assuranceError) throw assuranceError;
    if (staff.mfa_required && assurance.currentLevel !== "aal2") {
      throw new Error("Complete MFA verification before opening the staff workspace.");
    }
    setPendingStaff(null);
    setMfaMode(null);
    setStaffUser(staff);
    setStatus("authenticated");
  }

  if (status === "loading" || status === "checking") {
    return (
      <main className="staff-auth-loading" role="status">
        <span className="staff-auth-spinner" aria-hidden="true" />
        <p>Verifying your staff access…</p>
      </main>
    );
  }

  if (status === "authenticated" && staffUser) {
    return <ManagerialApp staffUser={staffUser} />;
  }

  if (status === "mfa_required" && pendingStaff) {
    return (
      <main className="staff-auth-page">
        <section className="staff-auth-main staff-auth-main--mfa" aria-labelledby="staff-mfa-title">
          <div className="staff-auth-form">
            <div className="staff-auth-mobile-brand"><span className="staff-auth-mark">PG</span><span><strong>PROGEAR PH</strong><small>SPORTS CENTER</small></span></div>
            <span className="staff-auth-eyebrow">ACCOUNT SECURITY</span>
            <h2 id="staff-mfa-title">{mfaMode === "enroll" ? "Set up staff verification" : "Verify it’s you"}</h2>
            <p className="staff-auth-intro">{mfaMode === "enroll" ? "Admin and Manager access requires an authenticator app." : "Enter the current code from your authenticator app to continue."}</p>
            {error && <p className="staff-auth-error" role="alert">{error}</p>}
            {mfaMode === "enroll" && !factorId && <button type="button" disabled={mfaBusy} onClick={beginMfaEnrollment}>{mfaBusy ? "Preparing…" : "Set up authenticator"}</button>}
            {qrCode && <div className="staff-mfa-setup">{ /* eslint-disable-next-line @next/next/no-img-element -- Authenticator returns a runtime SVG data URL. */ }
<img src={qrCode} alt="Authenticator setup QR code" width={192} height={192} /><p>Scan this code with your authenticator app.</p><p><strong>Setup key</strong><br /><code>{totpSecret}</code></p></div>}
            {factorId && <form onSubmit={verifyMfa}>
              <label htmlFor="staff-mfa-code">6-digit authenticator code</label>
              <input id="staff-mfa-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required value={verificationCode} onChange={(event) => setVerificationCode(event.target.value)} />
              <button type="submit" disabled={mfaBusy}>{mfaBusy ? "Verifying…" : "Verify and continue"}</button>
            </form>}
            <small className="staff-auth-security">If you have lost access to your authenticator, contact the ProGear account administrator. Recovery does not remove this verification requirement.</small>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="staff-auth-page">
      <section className="staff-auth-story" aria-label="ProGear staff portal">
        <Image className="staff-auth-photo" src="/images/progear-home-hero.webp" alt="" fill priority sizes="(max-width: 760px) 0px, 55vw" />
        <div className="staff-auth-brand"><span className="staff-auth-mark">PG</span><span><strong>PROGEAR PH</strong><small>SPORTS CENTER</small></span></div>
        <div className="staff-auth-message"><span>MANAGEMENT WORKSPACE</span><h1>Ready for<br />the next play.</h1><p>Store operations, inventory, and service—together in one place.</p></div>
        <div className="staff-auth-story-footer">PROGEAR · AUTHORIZED STAFF ACCESS</div>
      </section>
      <section className="staff-auth-main">
        <form onSubmit={handleLogin} className="staff-auth-form">
          <div className="staff-auth-mobile-brand"><span className="staff-auth-mark">PG</span><span><strong>PROGEAR PH</strong><small>SPORTS CENTER</small></span></div>
          <span className="staff-auth-eyebrow">STAFF PORTAL</span>
          <h2>Sign in to your workspace</h2>
          <p className="staff-auth-intro">Use the staff account issued by your ProGear Administrator.</p>
          {error && <p className="staff-auth-error" role="alert">{error}</p>}
          <label htmlFor="staff-email">Email address</label>
          <input id="staff-email" type="email" required autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@company.com" />
          <label htmlFor="staff-password">Password</label>
          <input id="staff-password" type="password" required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" />
          <button type="submit" disabled={submitting}>{submitting ? "Signing in…" : "Sign in"}</button>
          <div className="staff-auth-help"><strong>Need help with access?</strong><p>If your invitation expired or your access is suspended, contact a ProGear Administrator.</p><p>Administrators can request account recovery from the <Link href="/customer">customer sign-in page</Link>.</p></div>
          <small className="staff-auth-security">Your access is checked against your current staff role and employment status.</small>
        </form>
      </section>
    </main>
  );
}
