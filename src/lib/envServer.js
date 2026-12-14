import "server-only";
import { getPublicSupabaseEnv, isValidUuid, PLACEHOLDER_SUPABASE_URL } from "./envPublic.js";

if (typeof window !== "undefined") {
  throw new Error("envServer must only be imported in server-side code.");
}

const MIN_AUTH_SECRET_LENGTH = 16;
const SAFE_EMAIL_REGEX = /^[^\s@,"()\\]+@[^\s@,"()\\]+\.[^\s@,"()\\]+$/;
const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0"]);

export { getPublicSupabaseEnv, isValidUuid };

export function isProduction() {
  return process.env.NODE_ENV === "production";
}

export function isDeployedCloudRuntime() {
  return Boolean(
    process.env.VERCEL === "1" ||
      process.env.VERCEL_ENV === "production" ||
      process.env.VERCEL_ENV === "preview"
  );
}

export function isLocalSupabaseUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    return LOCAL_HOSTNAMES.has(parsed.hostname.toLowerCase());
  } catch (_) {
    return false;
  }
}

/**
 * Privileged server-side Supabase configuration.
 * Never falls back to NEXT_PUBLIC_SUPABASE_ANON_KEY or publishable keys.
 */
export function getServerSupabaseEnv() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");

  const serviceRoleKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    ""
  ).trim();

  const publicAnonKey = (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    ""
  ).trim();

  const usesPublicKey = Boolean(publicAnonKey && serviceRoleKey && serviceRoleKey === publicAnonKey);
  const isLocalUrl = isLocalSupabaseUrl(url);
  const isBlockedLocalInCloud = Boolean(isDeployedCloudRuntime() && isLocalUrl);
  const isUrlValid = Boolean(
    url &&
      url !== PLACEHOLDER_SUPABASE_URL &&
      /^https?:\/\//i.test(url) &&
      !isBlockedLocalInCloud
  );
  const isKeyValid = Boolean(
    serviceRoleKey &&
      serviceRoleKey !== "placeholder-service-key" &&
      serviceRoleKey !== "placeholder-anon-key" &&
      !usesPublicKey
  );

  return {
    url,
    serviceRoleKey,
    usesPublicKey,
    isLocalUrl,
    isBlockedLocalInCloud,
    isUrlValid,
    isKeyValid,
    isConfigured: isUrlValid && isKeyValid,
  };
}

/**
 * Validates privileged Supabase configuration and throws a descriptive error if invalid.
 */
export function assertServerSupabaseEnv() {
  const cfg = getServerSupabaseEnv();
  if (cfg.isBlockedLocalInCloud) {
    throw new Error(
      "Cloud runtime misconfiguration: production/preview deployments must not target local Supabase URLs."
    );
  }
  if (!cfg.isUrlValid) {
    throw new Error("Missing or invalid SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL.");
  }
  if (cfg.usesPublicKey) {
    throw new Error(
      "Server misconfiguration: SUPABASE_SERVICE_ROLE_KEY must not match NEXT_PUBLIC_SUPABASE_ANON_KEY."
    );
  }
  if (!cfg.isKeyValid) {
    throw new Error("Missing or invalid SUPABASE_SERVICE_ROLE_KEY for privileged server operations.");
  }
  return cfg;
}

/**
 * Returns the cryptographic HMAC signing secret from environment variables.
 * Never falls back to ADMIN_PASSWORD or hardcoded literals.
 */
export function getAuthSecret() {
  const secret = (process.env.AUTH_SECRET || "").trim();
  if (!secret || secret.length < MIN_AUTH_SECRET_LENGTH) {
    throw new Error(
      `AUTH_SECRET environment variable must be set and at least ${MIN_AUTH_SECRET_LENGTH} characters.`
    );
  }
  return secret;
}

/**
 * Returns configured admin identity credentials from environment variables.
 * No hardcoded fallback password is allowed.
 */
export function getAdminConfig() {
  const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || "";
  return {
    adminEmail,
    adminPassword,
    isConfigured: Boolean(adminEmail && adminPassword),
  };
}

/**
 * Validates critical environment variables required for production requests.
 */
export function assertProductionEnv() {
  if (!isProduction()) return;
  assertServerSupabaseEnv();
  getAuthSecret();
}

/**
 * Safely builds a PostgREST `.or()` filter string for user ownership checks,
 * guarding against non-UUID user IDs and PostgREST filter injection in emails.
 */
export function buildOwnerOrFilter(user, emailColumn = "email") {
  const parts = [];
  if (user && isValidUuid(user.id)) {
    parts.push(`user_id.eq.${user.id.trim()}`);
  }
  const cleanEmail = typeof user?.email === "string" ? user.email.trim().toLowerCase() : "";
  if (cleanEmail && SAFE_EMAIL_REGEX.test(cleanEmail)) {
    parts.push(`${emailColumn}.eq."${cleanEmail}"`);
  }
  return parts.length > 0 ? parts.join(",") : null;
}

