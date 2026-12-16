import "server-only";
import { createClient } from "@supabase/supabase-js";
import {
  assertServerSupabaseEnv,
  getPublicSupabaseEnv,
  getServerSupabaseEnv,
} from "./envServer.js";

/**
 * Privileged server-side Supabase client (service-role only).
 * Throws explicitly if SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing or equals anon key.
 */
export const getSupabaseServer = () => {
  const { url, serviceRoleKey } = assertServerSupabaseEnv();
  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
};

/**
 * Unprivileged server-side Supabase client for user-context auth flows
 * (signInWithPassword, signUp, exchangeCodeForSession) using public anon credentials.
 */
export const getSupabasePublicServer = (storageAdapter = null) => {
  const { url, anonKey, isConfigured } = getPublicSupabaseEnv();
  if (!isConfigured) {
    throw new Error("Missing or invalid NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY.");
  }
  return createClient(url, anonKey, {
    auth: {
      flowType: "pkce",
      // GoTrueClient only uses a custom `storage` adapter when `persistSession` is true
      persistSession: Boolean(storageAdapter),
      autoRefreshToken: false,
      detectSessionInUrl: false,
      ...(storageAdapter ? { storage: storageAdapter } : {}),
    },
  });
};

export const isServerSupabaseConfigured = () => {
  return getServerSupabaseEnv().isConfigured;
};
