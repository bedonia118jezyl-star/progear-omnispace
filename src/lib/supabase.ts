
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabasePublishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const progearEnvironment = process.env.NEXT_PUBLIC_PROGEAR_ENV;

if (!supabaseUrl || !supabasePublishableKey) {
  throw new Error("Supabase environment variables are missing.");
}

if (!progearEnvironment) {
  throw new Error("Set NEXT_PUBLIC_PROGEAR_ENV explicitly before starting the frontend.");
}

const projectByEnvironment: Record<string, string> = {
  staging: "wdhtqcsfprttjfidvyzq",
  production: "chirlzxkhscwfjhkwqug",
};
const localProjects: Record<string, string> = {
  "54321": "progear-local-reconstruction",
  "55421": "progear-clean-reconstruction",
};
const parsedSupabaseUrl = new URL(supabaseUrl);
let resolvedProject: string | undefined;

if (progearEnvironment === "local" || progearEnvironment === "test") {
  if (!(parsedSupabaseUrl.hostname === "127.0.0.1" || parsedSupabaseUrl.hostname === "localhost")) {
    throw new Error("Local and test frontends must use a loopback Supabase URL.");
  }
  resolvedProject = localProjects[parsedSupabaseUrl.port];
} else if (progearEnvironment in projectByEnvironment) {
  const expectedProject = projectByEnvironment[progearEnvironment];
  if (parsedSupabaseUrl.hostname !== `${expectedProject}.supabase.co`) {
    throw new Error("Supabase URL does not match NEXT_PUBLIC_PROGEAR_ENV.");
  }
  resolvedProject = expectedProject;
} else {
  throw new Error("NEXT_PUBLIC_PROGEAR_ENV must be local, test, staging, or production.");
}

const isLocal = progearEnvironment === "local" || progearEnvironment === "test";
if (!resolvedProject || parsedSupabaseUrl.protocol !== (isLocal ? "http:" : "https:")) {
  throw new Error("Supabase URL is not an approved target for NEXT_PUBLIC_PROGEAR_ENV.");
}

// Keep customer storage and auth events separate from the staff MFA session.
const customerPortal = typeof window !== "undefined" &&
  /^\/customer(?:\/|$)/.test(window.location.pathname);

export const supabase = createClient(
  supabaseUrl,
  supabasePublishableKey,
  customerPortal
    ? { auth: { storageKey: `sb-${resolvedProject}-customer-auth-token` } }
    : undefined
);
