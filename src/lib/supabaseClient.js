import { createClient } from "@supabase/supabase-js";
import { getPublicSupabaseEnv, PLACEHOLDER_SUPABASE_URL } from "./envPublic.js";

const { url, anonKey, isConfigured } = getPublicSupabaseEnv();

const supabaseUrl = isConfigured ? url : PLACEHOLDER_SUPABASE_URL;
const supabaseAnonKey = isConfigured ? anonKey : "placeholder-anon-key";

const memoryAuthStorage = new Map();

function readBrowserCookie(name) {
  if (typeof document === "undefined") return null;
  const prefix = `${encodeURIComponent(name)}=`;
  const parts = document.cookie ? document.cookie.split("; ") : [];
  for (const part of parts) {
    if (part.startsWith(prefix)) {
      try {
        return decodeURIComponent(part.slice(prefix.length));
      } catch {
        return part.slice(prefix.length);
      }
    }
  }
  return null;
}

function writeBrowserPkceCookie(name, value, maxAgeSeconds = 600) {
  if (typeof document === "undefined") return;
  const isHttps = typeof window !== "undefined" && window.location?.protocol === "https:";
  const secureFlag = isHttps ? "; Secure" : "";
  document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(
    value
  )}; Max-Age=${maxAgeSeconds}; Path=/; SameSite=Lax${secureFlag}`;
}

/**
 * Browser-safe storage adapter for Supabase PKCE:
 * - Persists ONLY short-lived `-code-verifier` keys in a Lax cookie so `/auth/callback`
 *   can complete server-side PKCE `exchangeCodeForSession`.
 * - Keeps all other transient client state in memory (never stores tokens in localStorage).
 */
const pkceCookieStorage = {
  getItem(key) {
    if (String(key).endsWith("-code-verifier")) {
      return readBrowserCookie(key) ?? memoryAuthStorage.get(key) ?? null;
    }
    return memoryAuthStorage.get(key) ?? null;
  },
  setItem(key, value) {
    memoryAuthStorage.set(key, value);
    if (String(key).endsWith("-code-verifier")) {
      writeBrowserPkceCookie(key, value, 600);
    }
  },
  removeItem(key) {
    memoryAuthStorage.delete(key);
    if (String(key).endsWith("-code-verifier")) {
      writeBrowserPkceCookie(key, "", 0);
    }
  },
};

// Client-side Supabase instance (uses ONLY public/anon key with PKCE enabled)
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    flowType: "pkce",
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storage: pkceCookieStorage,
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
