export const PLACEHOLDER_SUPABASE_URL = "https://placeholder-otz.supabase.co";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value) {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

/**
 * Public Supabase configuration (safe for browser / client bundles).
 * Reads only NEXT_PUBLIC_* environment variables.
 */
export function getPublicSupabaseEnv() {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const anonKey = (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    ""
  ).trim();

  const isConfigured = Boolean(
    url &&
      url !== PLACEHOLDER_SUPABASE_URL &&
      /^https?:\/\//i.test(url) &&
      anonKey &&
      anonKey !== "placeholder-anon-key"
  );

  return { url, anonKey, isConfigured };
}

