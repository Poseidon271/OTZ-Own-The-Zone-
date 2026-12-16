import "server-only";
import crypto from "node:crypto";
import { getSupabaseServer, isServerSupabaseConfigured } from "@/lib/supabaseServer";
import { sendEmailOtpVerificationEmail } from "@/lib/emailService";
import { getAdminConfig, isProduction } from "@/lib/envServer";
import { safeCompare, sanitizePublicRole } from "@/lib/serverAuth";
import { getClientIp } from "@/lib/rateLimit";

export const OTP_EXPIRY_MINUTES = 10;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_MAX_ATTEMPTS = 5;
export const COMPLETION_TOKEN_EXPIRY_MINUTES = 20;

const SAFE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getOtpSecret() {
  const authSecret = (process.env.AUTH_SECRET || "").trim();
  if (isProduction()) {
    if (!authSecret || authSecret.length < 16) {
      throw new Error("AUTH_SECRET must be set (at least 16 chars) for production OTP hashing.");
    }
    return authSecret;
  }
  return (
    authSecret ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "otz-dev-otp-hmac-fallback"
  );
}

export function hashOtpCode({ email, code, salt, purpose = "registration" }) {
  return crypto
    .createHmac("sha256", getOtpSecret())
    .update(`${purpose}:${String(email).trim().toLowerCase()}:${salt}:${String(code).trim()}`)
    .digest("hex");
}

export function hashCompletionToken(token) {
  return crypto
    .createHash("sha256")
    .update(String(token || ""))
    .digest("hex");
}

export function extractClientIp(request) {
  const ip = getClientIp(request);
  return ip === "unknown" ? "" : String(ip).slice(0, 80);
}

/**
 * Checks whether an email already belongs to an existing OTZ account
 * (ADMIN_EMAIL, `public.profiles`, or Supabase Auth).
 */
export async function checkEmailAccountExists(rawEmail) {
  const cleanEmail = String(rawEmail || "").trim().toLowerCase();
  if (!cleanEmail || !SAFE_EMAIL_REGEX.test(cleanEmail)) {
    return { exists: false, invalid: true };
  }

  const { adminEmail } = getAdminConfig();
  if (adminEmail && cleanEmail === adminEmail) {
    return { exists: true, reason: "admin" };
  }

  if (!isServerSupabaseConfigured()) {
    return { exists: false };
  }

  const adminSupabase = getSupabaseServer();

  if (typeof adminSupabase.rpc === "function") {
    const { data: existsViaRpc, error: rpcErr } = await adminSupabase.rpc(
      "otz_auth_email_exists",
      { p_email: cleanEmail }
    );
    if (!rpcErr && typeof existsViaRpc === "boolean") {
      return { exists: existsViaRpc, reason: existsViaRpc ? "rpc" : undefined };
    }
  }

  const { data: profileMatch, error: profErr } = await adminSupabase
    .from("profiles")
    .select("id")
    .ilike("email", cleanEmail)
    .limit(1)
    .maybeSingle();

  if (profErr) {
    throw new Error(profErr.message || "Unable to verify email availability.");
  }
  if (profileMatch?.id) {
    return { exists: true, reason: "profile" };
  }

  // Also check Supabase Auth in case an Auth user exists without a profile row
  if (adminSupabase.auth?.admin?.listUsers) {
    const { data: usersPage, error: listErr } = await adminSupabase.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    if (!listErr && Array.isArray(usersPage?.users)) {
      const found = usersPage.users.find(
        (u) => String(u?.email || "").trim().toLowerCase() === cleanEmail
      );
      if (found) {
        return { exists: true, reason: "auth" };
      }
    }
  }

  return { exists: false };
}

/**
 * Generates a cryptographically secure 6-digit OTP, invalidates prior active challenges,
 * stores only its salted HMAC hash, and dispatches a real transactional email via Resend.
 * Never returns the OTP code.
 */
export async function issueEmailOtpChallenge({ email, role = "brand", ipAddress = "" }) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail || !SAFE_EMAIL_REGEX.test(cleanEmail)) {
    return { ok: false, status: 400, error: "Please enter a valid email address." };
  }

  const { adminEmail } = getAdminConfig();
  if (adminEmail && cleanEmail === adminEmail) {
    return {
      ok: false,
      status: 403,
      error: "This email address is reserved and cannot be used for public registration.",
    };
  }

  if (!isServerSupabaseConfigured()) {
    return {
      ok: false,
      status: 503,
      error: "Authentication verification service is not configured.",
    };
  }

  const intendedRole = sanitizePublicRole(role);
  const adminSupabase = getSupabaseServer();
  const now = new Date();

  const otpCode = crypto.randomInt(100000, 1000000).toString();
  const salt = crypto.randomBytes(16).toString("hex");
  const otpHash = hashOtpCode({ email: cleanEmail, code: otpCode, salt });
  const expiresAt = new Date(now.getTime() + OTP_EXPIRY_MINUTES * 60 * 1000).toISOString();
  const resendAvailableAt = new Date(
    now.getTime() + OTP_RESEND_COOLDOWN_SECONDS * 1000
  ).toISOString();

  let challengeId = null;

  if (typeof adminSupabase.rpc === "function") {
    const { data: rpcRows, error: rpcErr } = await adminSupabase.rpc(
      "otz_issue_email_otp_atomic",
      {
        p_email: cleanEmail,
        p_intended_role: intendedRole,
        p_otp_hash: otpHash,
        p_salt: salt,
        p_expires_at: expiresAt,
        p_resend_available_at: resendAvailableAt,
        p_ip_address: String(ipAddress || "").slice(0, 80),
        p_max_attempts: OTP_MAX_ATTEMPTS,
      }
    );

    const rpcRow = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
    if (!rpcErr && rpcRow) {
      if (!rpcRow.ok) {
        return {
          ok: false,
          status: rpcRow.status_code || 429,
          retryAfterSeconds: rpcRow.retry_after_seconds || undefined,
          error: rpcRow.error_message || "Unable to issue verification code.",
        };
      }
      challengeId = rpcRow.challenge_id;
    }
  }

  if (!challengeId) {
    // Check active challenge for resend cooldown
    const { data: recentRows, error: recentErr } = await adminSupabase
      .from("email_otp_verifications")
      .select("id, resend_available_at, invalidated_at, consumed_at, expires_at")
      .eq("email", cleanEmail)
      .is("invalidated_at", null)
      .is("consumed_at", null)
      .order("created_at", { ascending: false })
      .limit(1);

    if (recentErr) {
      console.error("OTP cooldown lookup error:", recentErr.message || recentErr);
      return { ok: false, status: 500, error: "Unable to initiate email verification." };
    }

    const latest = Array.isArray(recentRows) ? recentRows[0] : null;
    if (latest && latest.resend_available_at) {
      const cooldownUntil = new Date(latest.resend_available_at);
      if (cooldownUntil > now) {
        const waitSeconds = Math.max(1, Math.ceil((cooldownUntil.getTime() - now.getTime()) / 1000));
        return {
          ok: false,
          status: 429,
          retryAfterSeconds: waitSeconds,
          error: `Please wait ${waitSeconds} seconds before requesting another verification code.`,
        };
      }
    }

    // Invalidate any previous unconsumed challenges for this email
    await adminSupabase
      .from("email_otp_verifications")
      .update({ invalidated_at: now.toISOString() })
      .eq("email", cleanEmail)
      .is("invalidated_at", null)
      .is("consumed_at", null);

    const { data: inserted, error: insertErr } = await adminSupabase
      .from("email_otp_verifications")
      .insert([
        {
          email: cleanEmail,
          intended_role: intendedRole,
          otp_hash: otpHash,
          salt,
          purpose: "registration",
          attempts: 0,
          max_attempts: OTP_MAX_ATTEMPTS,
          expires_at: expiresAt,
          resend_available_at: resendAvailableAt,
          ip_address: String(ipAddress || "").slice(0, 80),
        },
      ])
      .select("id")
      .single();

    if (insertErr || !inserted?.id) {
      console.error("OTP challenge insert error:", insertErr?.message || insertErr);
      return { ok: false, status: 500, error: "Unable to create verification challenge." };
    }
    challengeId = inserted.id;
  }

  const emailRes = await sendEmailOtpVerificationEmail({
    to: cleanEmail,
    code: otpCode,
    intendedRole,
    expiresMinutes: OTP_EXPIRY_MINUTES,
  });

  if (!emailRes?.sent) {
    // Roll back challenge so a failed email never leaves an active unusable OTP
    await adminSupabase
      .from("email_otp_verifications")
      .update({ invalidated_at: new Date().toISOString() })
      .eq("id", challengeId);

    const mappedStatus =
      emailRes?.configured === false
        ? 503
        : emailRes?.statusCode === 429
        ? 429
        : emailRes?.statusCode === 403
        ? 403
        : 502;

    return {
      ok: false,
      status: mappedStatus,
      error:
        emailRes?.error ||
        "Unable to deliver verification email. Please check email delivery configuration and try again.",
    };
  }

  return {
    ok: true,
    status: 200,
    expiresInSeconds: OTP_EXPIRY_MINUTES * 60,
    resendCooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    intendedRole,
  };
}

/**
 * Verifies a 6-digit email OTP atomically, enforcing expiry, single-use, and attempt limits.
 * Issues a short-lived completion token for final account creation.
 */
export async function verifyEmailOtpChallenge({ email, code }) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanCode = String(code || "").trim();

  if (!cleanEmail || !SAFE_EMAIL_REGEX.test(cleanEmail)) {
    return { ok: false, status: 400, error: "Valid email address is required." };
  }
  if (!/^\d{6}$/.test(cleanCode)) {
    return { ok: false, status: 400, error: "Please enter the 6-digit verification code." };
  }
  if (!isServerSupabaseConfigured()) {
    return { ok: false, status: 503, error: "Verification service is not configured." };
  }

  const adminSupabase = getSupabaseServer();
  const now = new Date();

  const { data: challenge, error: fetchErr } = await adminSupabase
    .from("email_otp_verifications")
    .select("*")
    .eq("email", cleanEmail)
    .is("invalidated_at", null)
    .is("consumed_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (fetchErr) {
    console.error("OTP lookup error:", fetchErr.message || fetchErr);
    return { ok: false, status: 500, error: "Unable to verify code right now." };
  }

  if (!challenge) {
    return {
      ok: false,
      status: 400,
      error: "No active verification code found. Please request a new code.",
    };
  }

  if (new Date(challenge.expires_at) <= now) {
    await adminSupabase
      .from("email_otp_verifications")
      .update({ invalidated_at: now.toISOString() })
      .eq("id", challenge.id);
    return {
      ok: false,
      status: 400,
      error: "Verification code has expired. Please request a new code.",
    };
  }

  if (Number(challenge.attempts) >= Number(challenge.max_attempts || OTP_MAX_ATTEMPTS)) {
    return {
      ok: false,
      status: 429,
      error: "Too many invalid attempts. Please request a new verification code.",
    };
  }

  const submittedHash = hashOtpCode({
    email: cleanEmail,
    code: cleanCode,
    salt: challenge.salt,
    purpose: challenge.purpose || "registration",
  });

  if (!safeCompare(challenge.otp_hash, submittedHash)) {
    const maxAttempts = Number(challenge.max_attempts || OTP_MAX_ATTEMPTS);
    let nextAttempts = Number(challenge.attempts) + 1;

    if (typeof adminSupabase.rpc === "function") {
      const { data: incRows, error: incErr } = await adminSupabase.rpc(
        "otz_increment_email_otp_attempt",
        { p_challenge_id: challenge.id }
      );
      const incRow = Array.isArray(incRows) ? incRows[0] : incRows;
      if (!incErr && incRow) {
        nextAttempts = Number(incRow.attempts);
      } else {
        const updatePatch = { attempts: nextAttempts };
        if (nextAttempts >= maxAttempts) {
          updatePatch.invalidated_at = now.toISOString();
        }
        await adminSupabase
          .from("email_otp_verifications")
          .update(updatePatch)
          .eq("id", challenge.id)
          .eq("attempts", challenge.attempts);
      }
    } else {
      const updatePatch = { attempts: nextAttempts };
      if (nextAttempts >= maxAttempts) {
        updatePatch.invalidated_at = now.toISOString();
      }
      await adminSupabase
        .from("email_otp_verifications")
        .update(updatePatch)
        .eq("id", challenge.id)
        .eq("attempts", challenge.attempts);
    }

    const remaining = Math.max(0, maxAttempts - nextAttempts);
    return {
      ok: false,
      status: remaining === 0 ? 429 : 400,
      error:
        remaining === 0
          ? "Maximum verification attempts reached. Please request a new code."
          : `Invalid verification code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`,
    };
  }

  const completionToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashCompletionToken(completionToken);
  const tokenExpiresAt = new Date(
    now.getTime() + COMPLETION_TOKEN_EXPIRY_MINUTES * 60 * 1000
  ).toISOString();

  // Atomic single-use claim: only succeeds if not already consumed/invalidated
  const { data: claimed, error: claimErr } = await adminSupabase
    .from("email_otp_verifications")
    .update({
      verified_at: now.toISOString(),
      consumed_at: now.toISOString(),
      verification_token_hash: tokenHash,
      verification_token_expires_at: tokenExpiresAt,
    })
    .eq("id", challenge.id)
    .is("consumed_at", null)
    .is("invalidated_at", null)
    .select("id, intended_role")
    .maybeSingle();

  if (claimErr || !claimed?.id) {
    return {
      ok: false,
      status: 409,
      error: "This verification code has already been used. Please request a new code.",
    };
  }

  return {
    ok: true,
    status: 200,
    completionToken,
    intendedRole: sanitizePublicRole(claimed.intended_role),
  };
}

/**
 * Validates a post-OTP registration completion token without allowing replay.
 */
export async function claimRegistrationCompletionToken({ email, completionToken }) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanToken = String(completionToken || "").trim();

  if (!cleanEmail || !SAFE_EMAIL_REGEX.test(cleanEmail) || !cleanToken) {
    return { ok: false, status: 400, error: "Valid email and verification token are required." };
  }
  if (!isServerSupabaseConfigured()) {
    return { ok: false, status: 503, error: "Authentication service is not configured." };
  }

  const adminSupabase = getSupabaseServer();
  const tokenHash = hashCompletionToken(cleanToken);
  const now = new Date();

  // Atomically claim the completion token so concurrent completion requests cannot both succeed
  const { data: claimed, error } = await adminSupabase
    .from("email_otp_verifications")
    .update({
      registration_completed_at: now.toISOString(),
      verification_token_hash: null,
    })
    .eq("email", cleanEmail)
    .eq("verification_token_hash", tokenHash)
    .is("invalidated_at", null)
    .is("registration_completed_at", null)
    .select("id, intended_role, verified_at, verification_token_expires_at")
    .maybeSingle();

  if (error) {
    console.error("Completion token claim error:", error.message || error);
    return { ok: false, status: 500, error: "Unable to validate email verification." };
  }

  if (!claimed || !claimed.verified_at) {
    return {
      ok: false,
      status: 403,
      error: "Email verification is required before creating an account.",
    };
  }

  if (
    !claimed.verification_token_expires_at ||
    new Date(claimed.verification_token_expires_at) <= now
  ) {
    await adminSupabase
      .from("email_otp_verifications")
      .update({ invalidated_at: now.toISOString() })
      .eq("id", claimed.id);
    return {
      ok: false,
      status: 400,
      error: "Email verification session expired. Please verify your email again.",
    };
  }

  return {
    ok: true,
    challengeId: claimed.id,
    intendedRole: sanitizePublicRole(claimed.intended_role),
  };
}

export async function releaseRegistrationCompletionToken({ challengeId, completionToken }) {
  if (!challengeId || !completionToken || !isServerSupabaseConfigured()) return;
  const adminSupabase = getSupabaseServer();
  await adminSupabase
    .from("email_otp_verifications")
    .update({
      registration_completed_at: null,
      verification_token_hash: hashCompletionToken(completionToken),
    })
    .eq("id", challengeId);
}

export async function markRegistrationCompleted(challengeId) {
  if (!challengeId || !isServerSupabaseConfigured()) return;
  const adminSupabase = getSupabaseServer();
  await adminSupabase
    .from("email_otp_verifications")
    .update({
      registration_completed_at: new Date().toISOString(),
      verification_token_hash: null,
    })
    .eq("id", challengeId);
}
