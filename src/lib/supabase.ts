import { createClient } from "@supabase/supabase-js";
import { supabaseConfig } from "./supabase-config";

const { supabaseUrl, supabasePublishableKey } = supabaseConfig;

// Preserve the existing managerial and staff invitation session.
export const supabase = createClient(supabaseUrl, supabasePublishableKey);
