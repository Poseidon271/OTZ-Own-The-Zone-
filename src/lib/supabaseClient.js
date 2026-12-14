import { createClient } from "@supabase/supabase-js";
import { getPublicSupabaseEnv, PLACEHOLDER_SUPABASE_URL } from "./envPublic.js";

const { url, anonKey, isConfigured } = getPublicSupabaseEnv();

const supabaseUrl = isConfigured ? url : PLACEHOLDER_SUPABASE_URL;
const supabaseAnonKey = isConfigured ? anonKey : "placeholder-anon-key";

// Client-side Supabase instance (uses ONLY public/anon key)
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: typeof window !== "undefined" ? window.localStorage : undefined,
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
});

export const isSupabaseConfigured = () => {
  return getPublicSupabaseEnv().isConfigured;
};

export default supabase;
