
"use client";

import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import ManagerialApp from "../managerial/ManagerialApp";

const API_URL = process.env.NEXT_PUBLIC_API_URL;

type AuthStatus = "loading" | "signed_out" | "checking" | "authenticated";

type StaffUser = {
  user_id: string;
  staff_id: number;
  account_type: "staff";
  role: "Admin" | "Manager" | "Inventory Staff" | "Sales Staff";
  name: string;
  email: string;
  permissions: string[];
};

export default function AuthGate() {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [staffUser, setStaffUser] = useState<StaffUser | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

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

        if (active) {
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

  if (status === "loading" || status === "checking") {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <p>Verifying your account...</p>
      </main>
    );
  }

  if (status === "authenticated" && staffUser) {
    return <ManagerialApp staffUser={staffUser} />;
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <form
        onSubmit={handleLogin}
        className="w-full max-w-md space-y-5 rounded-xl border bg-white p-8 shadow-sm"
      >
        <div>
          <h1 className="text-2xl font-bold">OmniSpace</h1>
          <p className="mt-1 text-sm text-gray-500">
            Sign in with your staff account.
          </p>
        </div>

        {error && (
          <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">
            {error}
          </p>
        )}

        <div>
          <label className="mb-1 block text-sm font-medium">
            Email
          </label>
          <input
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="w-full rounded-md border px-3 py-2"
            placeholder="Enter your email"
          />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium">
            Password
          </label>
          <input
            type="password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="w-full rounded-md border px-3 py-2"
            placeholder="Enter your password"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-md bg-black px-4 py-2 text-white disabled:opacity-50"
        >
          {submitting ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </main>
  );
}
