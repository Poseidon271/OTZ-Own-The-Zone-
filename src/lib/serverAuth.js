import "server-only";
import crypto from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSupabaseServer, isServerSupabaseConfigured } from "./supabaseServer.js";
import { db } from "./db.js";
import { getAdminConfig, getAuthSecret, isProduction } from "./envServer.js";

const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MIN_JTI_LENGTH = 16;
const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const FORM_CONTENT_TYPES = [
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "text/plain",
];

const TRUSTED_ROLES = new Set(["brand", "host", "admin", "ops", "user"]);
const RESTRICTED_ACCOUNT_STATES = new Set([
  "suspended",
  "deletion_requested",
  "deleted",
  "disabled",
  "banned",
  "deactivated",
]);
const VERIFIED_SESSION_SYMBOL = Symbol("otzVerifiedSessionUser");

export function isAccountRestricted(sbUser, profile = null) {
  if (sbUser?.banned_until) {
    const bannedUntilMs = new Date(sbUser.banned_until).getTime();
    if (Number.isFinite(bannedUntilMs) && bannedUntilMs > Date.now()) {
      return true;
    }
  }

  const profileState =
    typeof profile?.state === "string" ? profile.state.trim().toLowerCase() : "";
  if (RESTRICTED_ACCOUNT_STATES.has(profileState)) {
    return true;
  }

  const meta =
    profile?.metadata && typeof profile.metadata === "object" && !Array.isArray(profile.metadata)
      ? profile.metadata
      : null;
  const accountState =
    typeof meta?.account_state === "string" ? meta.account_state.trim().toLowerCase() : "";
  if (RESTRICTED_ACCOUNT_STATES.has(accountState)) {
    return true;
  }
  if (typeof meta?.deletion_requested_at === "string" ? meta.deletion_requested_at.trim().length > 0 : Boolean(meta?.deletion_requested_at)) {
    return true;
  }

  return false;
}

/**
 * Resolves the authoritative role for a Supabase Auth user.
 * - `user_metadata.role` NEVER grants admin or ops privileges.
 * - `public.profiles.role` NEVER grants admin or ops privileges.
 * - Admin/ops privileges derive ONLY from confirmed server-controlled `app_metadata.role`
 *   (or confirmed configured ADMIN_EMAIL when explicitly authorized with `app_metadata.role = "admin"`).
 */
export function resolveVerifiedSupabaseRole({
  sbUser,
  profile = null,
  isConfirmedAdminEmail = false,
}) {
  const isEmailConfirmed = Boolean(sbUser?.email_confirmed_at || sbUser?.confirmed_at);

  const rawAppRole =
    typeof sbUser?.app_metadata?.role === "string"
      ? sbUser.app_metadata.role.trim().toLowerCase()
      : null;

  if (rawAppRole && TRUSTED_ROLES.has(rawAppRole)) {
    if (rawAppRole === "admin" || rawAppRole === "ops") {
      if (isEmailConfirmed) {
        return rawAppRole;
      }
      const fallbackRole =
        typeof profile?.role === "string" ? profile.role.trim().toLowerCase() : "";
      return fallbackRole === "host" ? "host" : "brand";
    }
    return rawAppRole;
  }

  if (isConfirmedAdminEmail && rawAppRole === "admin") {
    return "admin";
  }

  const rawProfileRole =
    typeof profile?.role === "string" ? profile.role.trim().toLowerCase() : "";
  if (rawProfileRole === "host") {
    return "host";
  }
  if (rawProfileRole === "user") {
    return "user";
  }
  return "brand";
}

/**
 * Constant-time string comparison via fixed-length SHA-256 digests.
 */
export function safeCompare(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Restricts public self-registration roles strictly to non-privileged roles.
 */
export function sanitizePublicRole(role) {
  return typeof role === "string" && role.trim().toLowerCase() === "host" ? "host" : "brand";
}

export function isAdminOrOps(user) {
  return Boolean(user && (user.role === "admin" || user.role === "ops"));
}

/**
 * Strips sensitive fields (password_hash, password, internal account records)
 * and enforces a safe public shape for session users.
 */
export function sanitizeSessionUser(user, account = null) {
  if (!user || typeof user !== "object") return null;

  const { adminEmail } = getAdminConfig();
  const cleanEmail = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
  const isVerifiedInternal = Boolean(user[VERIFIED_SESSION_SYMBOL]);
  const isFileDbAdmin = Boolean(
    !isProduction() &&
      adminEmail &&
      cleanEmail === adminEmail &&
      user.id === "usr-admin-1" &&
      user.role === "admin"
  );

  let safeRole = sanitizePublicRole(user.role);
  if (isVerifiedInternal && typeof user.role === "string" && TRUSTED_ROLES.has(user.role)) {
    safeRole = user.role;
  } else if (user.trustedRole && TRUSTED_ROLES.has(user.trustedRole)) {
    safeRole = user.trustedRole;
  } else if (isFileDbAdmin) {
    safeRole = "admin";
  } else if (typeof user.role === "string" && user.role.trim().toLowerCase() === "user") {
    safeRole = "user";
  }

  const sanitized = {
    id: user.id,
    account_id: user.account_id || user.id,
    email: cleanEmail || user.email || "",
    name: user.name || user.full_name || "User",
    phone: user.phone || "",
    company: user.company || account?.company || "Personal Account",
    role: safeRole,
    state: user.state || account?.state || "verified",
    avatar_url: user.avatar_url || "",
    profile: user.profile || null,
  };

  Object.defineProperty(sanitized, VERIFIED_SESSION_SYMBOL, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  return sanitized;
}

/**
 * Generates an HMAC-SHA256 admin token carrying a unique session identifier (`jti`).
 * Prefer `createRevocableAdminSession()` when issuing sessions so the `jti` is persisted server-side.
 */
export function generateAdminToken(email, options = {}) {
  const secret = getAuthSecret();
  const { adminEmail } = getAdminConfig();
  const normalizedEmail = (email || "").trim().toLowerCase();

  if (!adminEmail || !normalizedEmail || normalizedEmail !== adminEmail) {
    throw new Error("Cannot issue admin session token for an unconfigured or non-admin email.");
  }

  const now = Date.now();
  const ttlMs =
    Number.isFinite(Number(options?.ttlMs)) && Number(options.ttlMs) > 0
      ? Number(options.ttlMs)
      : ADMIN_SESSION_TTL_MS;
  const jti =
    typeof options?.jti === "string" && options.jti.trim().length >= MIN_JTI_LENGTH
      ? options.jti.trim()
      : crypto.randomBytes(16).toString("hex");
  const actorId =
    typeof options?.actorId === "string" && options.actorId.trim()
      ? options.actorId.trim()
      : "usr-admin-1";

  const payload = {
    jti,
    id: actorId,
    email: normalizedEmail,
    role: "admin",
    name: "OTZ Administrator",
    iat: now,
    exp: now + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest("base64url");
  return `otz_adm.${payloadB64}.${signature}`;
}

function decodeSignedAdminPayload(token) {
  if (!token || typeof token !== "string" || !token.startsWith("otz_adm.")) {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [, payloadB64, sig] = parts;
  try {
    const secret = getAuthSecret();
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(payloadB64)
      .digest("base64url");

    if (
      sig.length !== expectedSig.length ||
      !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))
    ) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    return payload && typeof payload === "object" ? payload : null;
  } catch (_) {
    return null;
  }
}

/**
 * Issues and persists a revocable server-backed admin session (`public.admin_sessions`
 * in Supabase or local `admin_sessions` store in non-production offline mode).
 */
export async function createRevocableAdminSession(email, options = {}) {
  const token = generateAdminToken(email, options);
  const payload = decodeSignedAdminPayload(token);
  if (!payload?.jti) {
    throw new Error("Failed to encode revocable admin session.");
  }

  const row = {
    jti: payload.jti,
    actor_id: payload.id || "usr-admin-1",
    email: String(payload.email || "").trim().toLowerCase(),
    role: "admin",
    issued_at: new Date(payload.iat).toISOString(),
    expires_at: new Date(payload.exp).toISOString(),
    revoked_at: null,
    revoked_reason: null,
    metadata:
      options?.metadata && typeof options.metadata === "object" && !Array.isArray(options.metadata)
        ? options.metadata
        : {},
  };

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseServer();
    const { error } = await supabase.from("admin_sessions").insert([row]);
    if (error) {
      console.error("Failed to persist revocable admin session:", error.message || error);
      throw new Error("Failed to establish revocable admin session.");
    }
  } else if (!isProduction()) {
    db.insert("admin_sessions", row);
  } else {
    throw new Error("Database service is not configured for admin sessions.");
  }

  return {
    token,
    jti: row.jti,
    expiresAt: row.expires_at,
  };
}

/**
 * Revokes an admin token immediately by its signed `jti`.
 */
export async function revokeAdminSessionByToken(token, reason = "logout") {
  const payload = decodeSignedAdminPayload(token);
  const jti = typeof payload?.jti === "string" ? payload.jti.trim() : "";
  if (!jti || jti.length < MIN_JTI_LENGTH) return false;

  const revokedAt = new Date().toISOString();
  if (isServerSupabaseConfigured()) {
    try {
      const supabase = getSupabaseServer();
      const { error } = await supabase
        .from("admin_sessions")
        .update({
          revoked_at: revokedAt,
          revoked_reason: reason,
          updated_at: revokedAt,
        })
        .eq("jti", jti)
        .is("revoked_at", null);
      if (error) {
        console.error("Failed to revoke admin session:", error.message || error);
        return false;
      }
      return true;
    } catch (err) {
      console.error("revokeAdminSessionByToken error:", err.message || err);
      return false;
    }
  }

  if (!isProduction()) {
    try {
      db.update("admin_sessions", "jti", jti, {
        revoked_at: revokedAt,
        revoked_reason: reason,
      });
      return true;
    } catch (_) {}
  }

  return false;
}

/**
 * Revokes all active server-backed admin sessions for a specific email address
 * (used when an admin account is suspended or requests deletion).
 */
export async function revokeAdminSessionsByEmail(email, reason = "account_restricted") {
  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!cleanEmail) return false;

  const revokedAt = new Date().toISOString();
  if (isServerSupabaseConfigured()) {
    try {
      const supabase = getSupabaseServer();
      const { error } = await supabase
        .from("admin_sessions")
        .update({
          revoked_at: revokedAt,
          revoked_reason: reason,
          updated_at: revokedAt,
        })
        .eq("email", cleanEmail)
        .is("revoked_at", null);
      if (error) {
        console.error("Failed to revoke admin sessions by email:", error.message || error);
        return false;
      }
      return true;
    } catch (err) {
      console.error("revokeAdminSessionsByEmail error:", err.message || err);
      return false;
    }
  }

  if (!isProduction()) {
    try {
      const sessions = db.get("admin_sessions", (s) => s.email === cleanEmail && !s.revoked_at);
      sessions.forEach((s) => {
        db.update("admin_sessions", "jti", s.jti, {
          revoked_at: revokedAt,
          revoked_reason: reason,
        });
      });
      return true;
    } catch (_) {}
  }

  return false;
}

/**
 * Validates same-origin CSRF invariants for state-changing HTTP requests (POST/PUT/PATCH/DELETE).
 */
export function validateCsrfRequest(request) {
  if (!request || typeof request.headers?.get !== "function") {
    return { valid: true };
  }

  const method = String(request.method || "GET").toUpperCase();
  if (SAFE_HTTP_METHODS.has(method)) {
    return { valid: true };
  }

  const secFetchSite = (request.headers.get("sec-fetch-site") || "").trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    return { valid: false, status: 403, error: "Cross-site request blocked by CSRF policy." };
  }

  const forwardedHostRaw = request.headers.get("x-forwarded-host") || "";
  const forwardedHost = forwardedHostRaw.split(",")[0]?.trim().toLowerCase() || "";
  const headerHost = (request.headers.get("host") || "").trim().toLowerCase();
  let urlHost = "";
  try {
    if (request.url) {
      urlHost = new URL(request.url).host.toLowerCase();
    }
  } catch (_) {}

  const allowedHosts = new Set([forwardedHost, headerHost, urlHost].filter(Boolean));

  const originHeader = (request.headers.get("origin") || "").trim();
  if (originHeader) {
    if (originHeader === "null") {
      return { valid: false, status: 403, error: "Null origin blocked by CSRF policy." };
    }
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
        return { valid: false, status: 403, error: "Cross-origin request blocked by CSRF policy." };
      }
      return { valid: true };
    } catch (_) {
      return { valid: false, status: 403, error: "Invalid request origin." };
    }
  }

  const refererHeader = (request.headers.get("referer") || "").trim();
  if (refererHeader) {
    try {
      const refererHost = new URL(refererHeader).host.toLowerCase();
      if (allowedHosts.size > 0 && !allowedHosts.has(refererHost)) {
        return { valid: false, status: 403, error: "Cross-origin referer blocked by CSRF policy." };
      }
      return { valid: true };
    } catch (_) {
      return { valid: false, status: 403, error: "Invalid request referer." };
    }
  }

  // Neither Origin nor Referer provided: reject cookie-authenticated form posts or browser fetches lacking Origin
  const cookieHeader = (request.headers.get("cookie") || "").trim();
  const hasSessionCookie = /(?:^|;\s*)(?:otz_session|otz_token)=/i.test(cookieHeader);
  const hasBearerAuth = Boolean(request.headers.get("authorization") || request.headers.get("Authorization"));
  const contentType = (request.headers.get("content-type") || "").trim().toLowerCase();
  const isFormLikeBody = FORM_CONTENT_TYPES.some((t) => contentType.includes(t));

  if (hasSessionCookie && !hasBearerAuth && (isFormLikeBody || Boolean(secFetchSite))) {
    return { valid: false, status: 403, error: "Missing Origin header on authenticated request." };
  }

  return { valid: true };
}

export function enforceCsrf(request) {
  const result = validateCsrfRequest(request);
  if (!result.valid) {
    return NextResponse.json({ error: result.error }, { status: result.status || 403 });
  }
  return null;
}

/**
 * Extracts session token from Authorization header, Next.js httpOnly `otz_session` cookie, or Cookie header.
 */
export async function extractSessionToken(request) {
  if (request && typeof request.headers?.get === "function") {
    const authHeader = request.headers.get("authorization") || request.headers.get("Authorization");
    let headerToken = null;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      headerToken = authHeader.slice(7).trim();
    } else if (authHeader) {
      headerToken = authHeader.trim();
    }
    if (headerToken && headerToken !== "null" && headerToken !== "undefined") {
      return headerToken;
    }
  }

  try {
    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get("otz_session");
    if (sessionCookie?.value && sessionCookie.value !== "null" && sessionCookie.value !== "undefined") {
      return sessionCookie.value;
    }
  } catch (_) {}

  if (request && typeof request.headers?.get === "function") {
    const cookieHeader = request.headers.get("cookie") || "";
    const match = cookieHeader.match(/(?:^|;\s*)otz_session=([^;]+)/);
    if (match && match[1]) {
      const rawToken = decodeURIComponent(match[1]);
      if (rawToken && rawToken !== "null" && rawToken !== "undefined") {
        return rawToken;
      }
    }
  }

  return null;
}

/**
 * Verifies any session token:
 * 1. HMAC-signed revocable admin session token (otz_adm.*, verified against admin_sessions)
 * 2. Supabase Auth access token / JWT (ignoring user-editable user_metadata.role)
 * 3. Non-production local FileDb session fallback (sanitized, never exposes password_hash)
 */
export async function verifySessionToken(token) {
  if (!token || typeof token !== "string" || token === "null" || token === "undefined") return null;

  // 1. Signed & server-verifiable revocable admin session token (otz_adm.<payload>.<signature>)
  if (token.startsWith("otz_adm.")) {
    try {
      const { adminEmail } = getAdminConfig();
      if (!adminEmail) {
        console.error("ADMIN_EMAIL is not configured; rejecting admin session token.");
        return null;
      }

      const payload = decodeSignedAdminPayload(token);
      if (!payload) return null;

      const jti = typeof payload.jti === "string" ? payload.jti.trim() : "";
      const isExpired = typeof payload.exp !== "number" || Date.now() >= payload.exp;
      const isMatchingAdmin =
        payload.role === "admin" &&
        typeof payload.email === "string" &&
        payload.email.trim().toLowerCase() === adminEmail;

      if (isExpired || !isMatchingAdmin || jti.length < MIN_JTI_LENGTH) {
        return null;
      }

      if (isServerSupabaseConfigured()) {
        const supabase = getSupabaseServer();
        const { data: sessionRow, error: sessErr } = await supabase
          .from("admin_sessions")
          .select("jti, email, expires_at, revoked_at")
          .eq("jti", jti)
          .maybeSingle();

        if (sessErr) {
          console.error("Admin session verification lookup failed:", sessErr.message || sessErr);
          return null;
        }
        if (!sessionRow || sessionRow.revoked_at) {
          return null;
        }
        if (String(sessionRow.email || "").trim().toLowerCase() !== adminEmail) {
          return null;
        }
        const rowExpiryMs = new Date(sessionRow.expires_at).getTime();
        if (!Number.isFinite(rowExpiryMs) || Date.now() >= rowExpiryMs) {
          return null;
        }

        // Reject admin session if a matching profile row is suspended or deletion-requested
        const { data: adminProfile, error: profErr } = await supabase
          .from("profiles")
          .select("id, state, metadata")
          .eq("email", adminEmail)
          .maybeSingle();

        if (profErr) {
          const code = String(profErr.code || "");
          const msg = String(profErr.message || "");
          const isMissingProfilesTable =
            code === "42P01" ||
            code === "PGRST205" ||
            /could not find the table/i.test(msg) ||
            /does not exist/i.test(msg);
          if (!isMissingProfilesTable) {
            console.error("Admin profile status lookup failed:", msg || profErr);
            return null;
          }
        }
        if (adminProfile && isAccountRestricted(null, adminProfile)) {
          await revokeAdminSessionsByEmail(adminEmail, "account_restricted");
          return null;
        }
      } else if (!isProduction()) {
        const localSess = db.find("admin_sessions", "jti", jti);
        if (!localSess || localSess.revoked_at) {
          return null;
        }
        const localExpMs = new Date(localSess.expires_at).getTime();
        if (!Number.isFinite(localExpMs) || Date.now() >= localExpMs) {
          return null;
        }
      } else {
        return null;
      }

      return sanitizeSessionUser({
        id: payload.id || "usr-admin-1",
        account_id: "acc-admin-1",
        email: payload.email,
        role: "admin",
        trustedRole: "admin",
        name: payload.name || "OTZ Administrator",
        company: "OTZ Operations",
        state: "verified",
      });
    } catch (err) {
      console.error("Admin token verification error:", err.message || err);
    }
    return null;
  }

  // 2. Supabase Auth token verification
  if (isServerSupabaseConfigured()) {
    try {
      const supabase = getSupabaseServer();
      const {
        data: { user: sbUser },
        error,
      } = await supabase.auth.getUser(token);

      if (!error && sbUser) {
        const { adminEmail } = getAdminConfig();
        const sbEmail = sbUser.email?.trim().toLowerCase() || "";
        const isEmailConfirmed = Boolean(sbUser.email_confirmed_at || sbUser.confirmed_at);
        const isAdminEmailMatch = Boolean(adminEmail && sbEmail === adminEmail);

        // Reject ADMIN_EMAIL Supabase JWT unless email is confirmed AND app_metadata.role === "admin"
        // (protects against direct GoTrue self-registration even if email confirmation is disabled).
        if (isAdminEmailMatch && (!isEmailConfirmed || sbUser.app_metadata?.role !== "admin")) {
          return null;
        }

        const isConfirmedAdminEmail = Boolean(
          isAdminEmailMatch && isEmailConfirmed && sbUser.app_metadata?.role === "admin"
        );

        // Query profile record from public.profiles (used only for non-privileged public roles & metadata)
        let profile = null;
        const { data: profData, error: profError } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", sbUser.id)
          .maybeSingle();

        if (profError) {
          console.error("Profile lookup failed during session verification:", profError.message);
          return null;
        }
        if (profData) {
          profile = profData;
        }

        if (isAccountRestricted(sbUser, profile)) {
          return null;
        }

        const resolvedRole = resolveVerifiedSupabaseRole({
          sbUser,
          profile,
          isConfirmedAdminEmail,
        });

        const userName =
          profile?.full_name ||
          sbUser.user_metadata?.full_name ||
          sbUser.user_metadata?.name ||
          (resolvedRole === "admin"
            ? "OTZ Administrator"
            : sbEmail
            ? sbEmail.split("@")[0]
            : "User");

        const userPhone = profile?.phone || sbUser.user_metadata?.phone || sbUser.phone || "";
        const userCompany =
          profile?.company ||
          sbUser.user_metadata?.company ||
          sbUser.user_metadata?.company_name ||
          (resolvedRole === "admin" ? "OTZ Operations" : "Personal Account");

        return sanitizeSessionUser({
          id: sbUser.id,
          account_id: sbUser.id,
          email: sbEmail,
          name: userName,
          phone: userPhone,
          company: userCompany,
          role: resolvedRole,
          trustedRole: resolvedRole,
          state: "verified",
          avatar_url:
            profile?.avatar_url ||
            sbUser.user_metadata?.avatar_url ||
            sbUser.user_metadata?.picture ||
            "",
          profile: profile || {
            niche: "",
            goals: [],
            primary_goal: "",
            budget_band: "",
            geography: "",
            timeline: "",
          },
        });
      }
    } catch (sbErr) {
      console.error("Supabase token verification failed:", sbErr.message || sbErr);
    }
  }

  // 3. Local FileDb session fallback (strictly disabled in production, never exposes password_hash)
  if (!isProduction()) {
    try {
      const session = db.find("sessions", "token", token);
      if (session && !session.revoked_at && new Date() <= new Date(session.expires_at)) {
        const user = db.find("users", "id", session.user_id);
        if (user) {
          const account = db.find("accounts", "id", user.account_id);
          if (account?.state !== "suspended") {
            return sanitizeSessionUser(user, account);
          }
        }
      }
    } catch (_) {}
  }

  return null;
}

/**
 * Server-side helper to extract and verify session user from request cookies or Authorization header.
 */
export async function getSessionUser(request) {
  try {
    const token = await extractSessionToken(request);
    if (!token) return null;
    return await verifySessionToken(token);
  } catch (err) {
    console.error("getSessionUser error:", err);
    return null;
  }
}
