import { createClient } from "@supabase/supabase-js";
import { supabaseConfig } from "./supabase-config";

const { supabaseUrl, supabasePublishableKey, resolvedProject } = supabaseConfig;

// A customer session must never replace the managerial session or receive its
// sign-out broadcasts. Do not migrate old shared tokens: their role is unknown.
export const customerSupabase = createClient(supabaseUrl, supabasePublishableKey, {
  auth: {
    storageKey: `progear-customer-auth-v2:${resolvedProject}`,
    persistSession: true,
    autoRefreshToken: true,
  },
});
