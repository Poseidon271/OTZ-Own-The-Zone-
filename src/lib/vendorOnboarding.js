import "server-only";
import crypto from "node:crypto";
import { db } from "./db.js";
import { isProduction, isValidUuid } from "./envServer.js";
import { getSupabaseServer, isServerSupabaseConfigured } from "./supabaseServer.js";
import {
  sendVendorAcceptanceEmail,
  sendVendorDeclineEmail,
} from "./emailService.js";
import { MARKETPLACE_CATEGORIES } from "@/data/marketplaceTaxonomy";

const MAX_NUMERIC_12_2 = 9999999999.99;
const DECIMAL_PRICE_REGEX = /^\d+(?:\.\d{1,2})?$/;
const VALID_CATEGORY_IDS = new Set(MARKETPLACE_CATEGORIES.map((c) => c.id));

export class OnboardingValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "OnboardingValidationError";
    this.status = 400;
  }
}

export class OnboardingNotFoundError extends Error {
  constructor(message = "Onboarding invitation not found.") {
    super(message);
    this.name = "OnboardingNotFoundError";
    this.status = 404;
  }
}

export class OnboardingConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = "OnboardingConflictError";
    this.status = 409;
  }
}

export class OnboardingGoneError extends Error {
  constructor(message = "This onboarding link has expired or has already been used.") {
    super(message);
    this.name = "OnboardingGoneError";
    this.status = 410;
  }
}

export class OnboardingUnavailableError extends Error {
  constructor(message = "Vendor onboarding database service is unavailable.") {
    super(message);
    this.name = "OnboardingUnavailableError";
    this.status = 503;
  }
}

export function getOnboardingTokenTtlHours() {
  const parsed = Number(process.env.VENDOR_ONBOARDING_TOKEN_TTL_HOURS);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 720) {
    return parsed;
  }
  return 168; // 7 days default
}

export function generateOnboardingToken() {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashOnboardingToken(rawToken) {
  const clean = typeof rawToken === "string" ? rawToken.trim() : "";
  if (clean.length < 24) {
    throw new OnboardingValidationError("Malformed onboarding token.");
  }
  return crypto.createHash("sha256").update(clean).digest("hex");
}

export function resolveAppBaseUrl(request) {
  const explicit = (
    process.env.SITE_URL ||
    process.env.APP_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  if (explicit && /^https?:\/\//i.test(explicit)) {
    return explicit;
  }

  if (request?.url) {
    try {
      return new URL(request.url).origin;
    } catch (_) {}
  }

  const vercelUrl = (process.env.VERCEL_URL || "").trim().replace(/\/+$/, "");
  if (vercelUrl) {
    return vercelUrl.startsWith("http") ? vercelUrl : `https://${vercelUrl}`;
  }

  return "http://127.0.0.1:3000";
}

function assertLocalFallbackAllowed() {
  if (isProduction()) {
    throw new OnboardingUnavailableError(
      "Vendor onboarding database is unavailable because Supabase is not configured in production."
    );
  }
}

function cleanRequiredString(value, fieldLabel, minLen = 1) {
  if (typeof value !== "string" || value.trim().length < minLen) {
    throw new OnboardingValidationError(
      minLen > 1
        ? `${fieldLabel} is required (minimum ${minLen} characters).`
        : `${fieldLabel} is required.`
    );
  }
  return value.trim();
}

function cleanOptionalString(value, maxLen = 4000) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

function cleanOptionalUrl(value, fieldLabel) {
  const str = cleanOptionalString(value, 500);
  if (!str) return null;
  if (str.startsWith("/")) {
    if (str.startsWith("//")) {
      throw new OnboardingValidationError(`${fieldLabel} must be a valid relative path or http(s) URL.`);
    }
    return str;
  }
  let parsed;
  try {
    parsed = new URL(str);
  } catch (_) {
    throw new OnboardingValidationError(`${fieldLabel} must be a valid http(s) URL.`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new OnboardingValidationError(`${fieldLabel} must use https:// or http://.`);
  }
  return str;
}

function cleanStringArray(value, fieldLabel, { required = false, defaultValue = [] } = {}) {
  let list = value;
  if (typeof list === "string") {
    list = list
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (list === undefined || list === null) {
    if (required) {
      throw new OnboardingValidationError(`${fieldLabel} must contain at least one item.`);
    }
    return [...defaultValue];
  }
  if (!Array.isArray(list)) {
    throw new OnboardingValidationError(`${fieldLabel} must be a list of non-empty values.`);
  }
  const cleaned = Array.from(
    new Set(
      list
        .filter((x) => typeof x === "string" && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 120))
    )
  );
  if (required && cleaned.length === 0) {
    throw new OnboardingValidationError(`${fieldLabel} must contain at least one item.`);
  }
  return cleaned;
}

function cleanRawPrice(value) {
  if (value === undefined || value === null || value === "") {
    throw new OnboardingValidationError("Starting price (raw_price) is required.");
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0 || value > MAX_NUMERIC_12_2) {
      throw new OnboardingValidationError(
        `Starting price must be a non-negative number up to ${MAX_NUMERIC_12_2}.`
      );
    }
    return Number(value.toFixed(2));
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!DECIMAL_PRICE_REGEX.test(trimmed)) {
      throw new OnboardingValidationError(
        "Starting price must be a valid non-negative number with up to 2 decimal places."
      );
    }
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n < 0 || n > MAX_NUMERIC_12_2) {
      throw new OnboardingValidationError("Starting price is out of supported range.");
    }
    return n;
  }
  throw new OnboardingValidationError("Starting price must be numeric.");
}

function derivePriceBand(rawPrice, explicitBand) {
  const cleanBand = cleanOptionalString(explicitBand, 80);
  if (cleanBand) return cleanBand;
  if (rawPrice >= 1000000) return "₹10L+";
  if (rawPrice >= 200000) return "₹2L - ₹10L";
  if (rawPrice >= 50000) return "₹50K - ₹2L";
  return "₹10K - ₹50K";
}

function cleanPricingPackages(rawPackages, fallbackPrice) {
  if (!Array.isArray(rawPackages)) return [];
  const cleaned = [];
  for (const pkg of rawPackages.slice(0, 12)) {
    if (!pkg || typeof pkg !== "object") continue;
    const name = cleanOptionalString(pkg.name || pkg.option, 120);
    if (!name) continue;
    const pkgPriceRaw = pkg.price === "" || pkg.price === undefined || pkg.price === null
      ? fallbackPrice
      : Number(pkg.price);
    const price = Number.isFinite(pkgPriceRaw) && pkgPriceRaw >= 0 ? Number(pkgPriceRaw.toFixed(2)) : 0;
    cleaned.push({
      name,
      specs: cleanOptionalString(pkg.specs, 300),
      estimatedReach: cleanOptionalString(pkg.estimatedReach, 120),
      price,
      unit: cleanOptionalString(pkg.unit, 60) || "per campaign",
    });
  }
  return cleaned;
}

function cleanMediaAssets(rawList, fieldLabel) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const item of rawList.slice(0, 10)) {
    if (!item || typeof item !== "object") continue;
    const url = cleanOptionalUrl(item.url, fieldLabel);
    if (!url) continue;
    out.push({
      url,
      path: cleanOptionalString(item.path, 300),
      bucket: cleanOptionalString(item.bucket, 80),
      name: cleanOptionalString(item.name, 160) || "attachment",
      mimeType: cleanOptionalString(item.mimeType, 100),
      size: Number.isFinite(Number(item.size)) ? Number(item.size) : 0,
      kind: item.kind === "document" ? "document" : "photo",
    });
  }
  return out;
}

async function writeAuditLog(supabase, entry) {
  const { error } = await supabase.from("audit_logs").insert([entry]);
  if (error) {
    console.error("Failed to persist audit_logs entry:", error.message || error);
    throw new OnboardingUnavailableError("Audit logging service is unavailable.");
  }
}

export async function acceptVendorSubmission({
  submissionId,
  actor,
  baseUrl,
  notes,
  resend = false,
  emailTransport = null,
}) {
  const cleanId = typeof submissionId === "string" ? submissionId.trim() : "";
  if (!cleanId) throw new OnboardingValidationError("Submission ID is required.");
  if (!actor || !actor.id) throw new OnboardingValidationError("Authenticated admin actor is required.");

  const actorId = String(actor.id).trim();
  const actorUuid = isValidUuid(actorId) ? actorId : null;
  const ttlHours = getOnboardingTokenTtlHours();
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
  const nowIso = new Date().toISOString();
  const cleanNotes = notes !== undefined ? cleanOptionalString(notes, 1000) : undefined;

  if (isServerSupabaseConfigured()) {
    if (!isValidUuid(cleanId)) {
      throw new OnboardingValidationError("Invalid submission ID format.");
    }

    const supabase = getSupabaseServer();
    const { data: existing, error: fetchErr } = await supabase
      .from("vendor_submissions")
      .select("*")
      .eq("id", cleanId)
      .maybeSingle();

    if (fetchErr) {
      console.error("Supabase fetch vendor_submission error:", fetchErr.message);
      throw new OnboardingUnavailableError("Unable to load vendor submission.");
    }
    if (!existing) {
      throw new OnboardingNotFoundError("Vendor submission not found.");
    }

    const status = String(existing.status || "New");
    const decision = String(existing.decision || "").toLowerCase();
    const onboardingStatus = String(existing.onboarding_status || "not_started").toLowerCase();

    if (!resend) {
      if (
        decision === "accepted" ||
        ["Accepted", "Onboarding Sent", "Listing Submitted", "Approved"].includes(status)
      ) {
        throw new OnboardingConflictError(
          "Vendor application has already been accepted. Duplicate acceptance is prevented."
        );
      }
      if (decision === "declined" || ["Declined", "Rejected"].includes(status)) {
        throw new OnboardingConflictError(
          "Declined vendor applications cannot be accepted."
        );
      }
    } else {
      if (decision !== "accepted" && !["Accepted", "Onboarding Sent"].includes(status)) {
        throw new OnboardingConflictError(
          "Only previously accepted vendor submissions can resend an onboarding invite."
        );
      }
      if (
        ["Listing Submitted", "Approved"].includes(status) ||
        ["submitted", "under_review", "approved"].includes(onboardingStatus)
      ) {
        throw new OnboardingConflictError(
          "Vendor has already submitted their completed listing."
        );
      }
    }

    // Revoke any previous unused tokens for this submission before creating a fresh token
    await supabase
      .from("vendor_onboarding_tokens")
      .update({ revoked_at: nowIso })
      .eq("vendor_submission_id", cleanId)
      .is("used_at", null)
      .is("revoked_at", null);

    const rawToken = generateOnboardingToken();
    const tokenHash = hashOnboardingToken(rawToken);

    const { data: tokenRow, error: tokErr } = await supabase
      .from("vendor_onboarding_tokens")
      .insert([
        {
          vendor_submission_id: cleanId,
          token_hash: tokenHash,
          vendor_email: String(existing.email || "").trim().toLowerCase(),
          expires_at: expiresAt,
          created_by: actorUuid,
        },
      ])
      .select("id, expires_at")
      .single();

    if (tokErr || !tokenRow) {
      console.error("Failed to create vendor_onboarding_tokens row:", tokErr?.message || tokErr);
      throw new OnboardingUnavailableError("Unable to create vendor onboarding token.");
    }

    const onboardingUrl = `${String(baseUrl || "").replace(/\/+$/, "")}/vendor-onboarding/${rawToken}`;

    const emailResult = await sendVendorAcceptanceEmail(
      {
        to: existing.email,
        vendorName: existing.name,
        businessName: existing.business_name,
        mediaType: existing.media_category || existing.media_type,
        onboardingUrl,
        expiresAt,
      },
      emailTransport ? { transport: emailTransport } : {}
    );

    const updatePayload = {
      status: emailResult.sent ? "Onboarding Sent" : "Accepted",
      decision: "accepted",
      decision_reason: null,
      reviewed_by: actorUuid,
      reviewed_at: nowIso,
      onboarding_status: emailResult.sent ? "invited" : "email_failed",
      email_delivery_status: emailResult.sent ? "sent" : "failed",
      email_delivery_error: emailResult.sent ? null : emailResult.error || "Email delivery failed.",
      email_sent_at: emailResult.sent ? nowIso : existing.email_sent_at || null,
      ...(cleanNotes !== undefined ? { notes: cleanNotes || null } : {}),
    };

    const { data: updated, error: updErr } = await supabase
      .from("vendor_submissions")
      .update(updatePayload)
      .eq("id", cleanId)
      .select("*")
      .single();

    if (updErr || !updated) {
      console.error("Failed to update accepted vendor submission:", updErr?.message || updErr);
      throw new OnboardingUnavailableError("Failed to update vendor submission status.");
    }

    await writeAuditLog(supabase, {
      actor_id: actorId,
      action: resend ? "resend_vendor_onboarding" : "accept_vendor_submission",
      entity: "vendor_submissions",
      entity_id: cleanId,
      before: {
        status: existing.status,
        decision: existing.decision || null,
        onboarding_status: existing.onboarding_status || "not_started",
      },
      after: {
        status: updated.status,
        decision: updated.decision,
        onboarding_status: updated.onboarding_status,
        email_delivery_status: updated.email_delivery_status,
        token_id: tokenRow.id,
        expires_at: tokenRow.expires_at,
      },
      metadata: {
        email_provider: emailResult.provider || "resend",
        email_sent: Boolean(emailResult.sent),
        email_error: emailResult.sent ? null : emailResult.error || null,
      },
    });

    return {
      submission: updated,
      emailResult,
      tokenMeta: {
        tokenId: tokenRow.id,
        expiresAt: tokenRow.expires_at,
      },
    };
  }

  // Non-production dev FileDb fallback
  assertLocalFallbackAllowed();
  const existing = db.find("vendor_submissions", "id", cleanId);
  if (!existing) throw new OnboardingNotFoundError("Vendor submission not found.");
  if (!resend && (existing.decision === "accepted" || existing.status === "Onboarding Sent" || existing.status === "Accepted")) {
    throw new OnboardingConflictError("Vendor application has already been accepted.");
  }

  const rawToken = generateOnboardingToken();
  const tokenHash = hashOnboardingToken(rawToken);
  const existingTokens = db.get("vendor_onboarding_tokens") || [];
  for (const t of existingTokens) {
    if (t.vendor_submission_id === cleanId && !t.used_at && !t.revoked_at) {
      db.update("vendor_onboarding_tokens", "id", t.id, { revoked_at: nowIso });
    }
  }
  const tokenRow = db.insert("vendor_onboarding_tokens", {
    vendor_submission_id: cleanId,
    token_hash: tokenHash,
    vendor_email: existing.email,
    draft_payload: {},
    expires_at: expiresAt,
    used_at: null,
    revoked_at: null,
    submitted_listing_id: null,
    created_by: actorId,
  });

  const onboardingUrl = `${String(baseUrl || "").replace(/\/+$/, "")}/vendor-onboarding/${rawToken}`;
  const emailResult = await sendVendorAcceptanceEmail(
    {
      to: existing.email,
      vendorName: existing.name,
      businessName: existing.business_name,
      mediaType: existing.media_category || existing.media_type,
      onboardingUrl,
      expiresAt,
    },
    emailTransport ? { transport: emailTransport } : {}
  );

  const updated = db.update("vendor_submissions", "id", cleanId, {
    status: emailResult.sent ? "Onboarding Sent" : "Accepted",
    decision: "accepted",
    reviewed_by: actorId,
    reviewed_at: nowIso,
    onboarding_status: emailResult.sent ? "invited" : "email_failed",
    email_delivery_status: emailResult.sent ? "sent" : "failed",
    email_delivery_error: emailResult.sent ? null : emailResult.error,
    email_sent_at: emailResult.sent ? nowIso : existing.email_sent_at || null,
  });

  return {
    submission: updated,
    emailResult,
    tokenMeta: { tokenId: tokenRow.id, expiresAt },
  };
}

export async function declineVendorSubmission({
  submissionId,
  actor,
  reason = "",
  emailTransport = null,
}) {
  const cleanId = typeof submissionId === "string" ? submissionId.trim() : "";
  if (!cleanId) throw new OnboardingValidationError("Submission ID is required.");
  if (!actor || !actor.id) throw new OnboardingValidationError("Authenticated admin actor is required.");

  const actorId = String(actor.id).trim();
  const actorUuid = isValidUuid(actorId) ? actorId : null;
  const cleanReason = cleanOptionalString(reason, 1000);
  const nowIso = new Date().toISOString();

  if (isServerSupabaseConfigured()) {
    if (!isValidUuid(cleanId)) {
      throw new OnboardingValidationError("Invalid submission ID format.");
    }
    const supabase = getSupabaseServer();
    const { data: existing, error: fetchErr } = await supabase
      .from("vendor_submissions")
      .select("*")
      .eq("id", cleanId)
      .maybeSingle();

    if (fetchErr) {
      throw new OnboardingUnavailableError("Unable to load vendor submission.");
    }
    if (!existing) {
      throw new OnboardingNotFoundError("Vendor submission not found.");
    }

    const status = String(existing.status || "New");
    const decision = String(existing.decision || "").toLowerCase();
    if (decision === "declined" || ["Declined", "Rejected"].includes(status)) {
      throw new OnboardingConflictError("Vendor application has already been declined.");
    }
    if (["Listing Submitted", "Approved"].includes(status)) {
      throw new OnboardingConflictError(
        "Cannot decline a vendor whose completed listing has already been submitted or approved."
      );
    }

    // Revoke any active onboarding tokens
    await supabase
      .from("vendor_onboarding_tokens")
      .update({ revoked_at: nowIso })
      .eq("vendor_submission_id", cleanId)
      .is("used_at", null)
      .is("revoked_at", null);

    const emailResult = await sendVendorDeclineEmail(
      {
        to: existing.email,
        vendorName: existing.name,
        businessName: existing.business_name,
        reason: cleanReason,
      },
      emailTransport ? { transport: emailTransport } : {}
    );

    const emailStatus = emailResult.sent
      ? "sent"
      : emailResult.configured
      ? "failed"
      : "not_sent";

    const { data: updated, error: updErr } = await supabase
      .from("vendor_submissions")
      .update({
        status: "Declined",
        decision: "declined",
        decision_reason: cleanReason || null,
        notes: cleanReason || existing.notes || null,
        reviewed_by: actorUuid,
        reviewed_at: nowIso,
        email_delivery_status: emailStatus,
        email_delivery_error: emailResult.sent ? null : emailResult.configured ? emailResult.error : null,
        email_sent_at: emailResult.sent ? nowIso : existing.email_sent_at || null,
      })
      .eq("id", cleanId)
      .select("*")
      .single();

    if (updErr || !updated) {
      throw new OnboardingUnavailableError("Failed to update declined vendor submission.");
    }

    await writeAuditLog(supabase, {
      actor_id: actorId,
      action: "decline_vendor_submission",
      entity: "vendor_submissions",
      entity_id: cleanId,
      before: {
        status: existing.status,
        decision: existing.decision || null,
      },
      after: {
        status: updated.status,
        decision: updated.decision,
        decision_reason: updated.decision_reason,
      },
      metadata: {
        email_sent: Boolean(emailResult.sent),
        email_configured: Boolean(emailResult.configured),
        email_error: emailResult.sent ? null : emailResult.error || null,
      },
    });

    return { submission: updated, emailResult };
  }

  assertLocalFallbackAllowed();
  const existing = db.find("vendor_submissions", "id", cleanId);
  if (!existing) throw new OnboardingNotFoundError("Vendor submission not found.");
  if (existing.decision === "declined" || existing.status === "Declined") {
    throw new OnboardingConflictError("Vendor application has already been declined.");
  }

  const emailResult = await sendVendorDeclineEmail(
    {
      to: existing.email,
      vendorName: existing.name,
      businessName: existing.business_name,
      reason: cleanReason,
    },
    emailTransport ? { transport: emailTransport } : {}
  );

  const updated = db.update("vendor_submissions", "id", cleanId, {
    status: "Declined",
    decision: "declined",
    decision_reason: cleanReason || null,
    reviewed_by: actorId,
    reviewed_at: nowIso,
  });

  return { submission: updated, emailResult };
}

function assertTokenRecordActive(tokenRow) {
  if (!tokenRow) {
    throw new OnboardingNotFoundError("Invalid onboarding invitation link.");
  }
  if (tokenRow.revoked_at) {
    throw new OnboardingGoneError(
      "This onboarding link has been revoked or replaced by a newer invitation."
    );
  }
  if (tokenRow.used_at || tokenRow.submitted_listing_id) {
    throw new OnboardingGoneError(
      "This onboarding link has already been used to submit your listing."
    );
  }
  const expMs = new Date(tokenRow.expires_at).getTime();
  if (!Number.isFinite(expMs) || Date.now() >= expMs) {
    throw new OnboardingGoneError(
      "This onboarding link has expired. Please contact OTZ Operations for a fresh link."
    );
  }
}

export async function getVendorOnboardingSession(rawToken) {
  const tokenHash = hashOnboardingToken(rawToken);

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseServer();
    const { data: tokenRow, error: tokErr } = await supabase
      .from("vendor_onboarding_tokens")
      .select("id, vendor_submission_id, vendor_email, draft_payload, expires_at, used_at, revoked_at, submitted_listing_id")
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (tokErr) {
      throw new OnboardingUnavailableError("Unable to verify onboarding link.");
    }
    assertTokenRecordActive(tokenRow);

    const { data: subRow, error: subErr } = await supabase
      .from("vendor_submissions")
      .select("id, name, business_name, email, phone, media_type, media_category, location, status, onboarding_status")
      .eq("id", tokenRow.vendor_submission_id)
      .maybeSingle();

    if (subErr || !subRow) {
      throw new OnboardingNotFoundError("Associated vendor application not found.");
    }

    return {
      tokenId: tokenRow.id,
      expiresAt: tokenRow.expires_at,
      draftPayload:
        tokenRow.draft_payload && typeof tokenRow.draft_payload === "object"
          ? tokenRow.draft_payload
          : {},
      submission: subRow,
    };
  }

  assertLocalFallbackAllowed();
  const tokenRow = db.find("vendor_onboarding_tokens", "token_hash", tokenHash);
  assertTokenRecordActive(tokenRow);
  const subRow = db.find("vendor_submissions", "id", tokenRow.vendor_submission_id);
  if (!subRow) throw new OnboardingNotFoundError("Associated vendor application not found.");

  return {
    tokenId: tokenRow.id,
    expiresAt: tokenRow.expires_at,
    draftPayload: tokenRow.draft_payload || {},
    submission: subRow,
  };
}

export async function saveVendorOnboardingDraft(rawToken, draftPayload) {
  const tokenHash = hashOnboardingToken(rawToken);
  if (!draftPayload || typeof draftPayload !== "object" || Array.isArray(draftPayload)) {
    throw new OnboardingValidationError("Draft payload must be a JSON object.");
  }

  const serialized = JSON.stringify(draftPayload);
  if (serialized.length > 100_000) {
    throw new OnboardingValidationError("Draft payload exceeds maximum allowed size.");
  }

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseServer();
    const { data: tokenRow, error: tokErr } = await supabase
      .from("vendor_onboarding_tokens")
      .select("id, vendor_submission_id, expires_at, used_at, revoked_at, submitted_listing_id")
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (tokErr) throw new OnboardingUnavailableError("Unable to save onboarding draft.");
    assertTokenRecordActive(tokenRow);

    const { error: updErr } = await supabase
      .from("vendor_onboarding_tokens")
      .update({ draft_payload: draftPayload })
      .eq("id", tokenRow.id);
    if (updErr) throw new OnboardingUnavailableError("Unable to persist onboarding draft.");

    await supabase
      .from("vendor_submissions")
      .update({ onboarding_status: "in_progress" })
      .eq("id", tokenRow.vendor_submission_id)
      .in("onboarding_status", ["invited", "email_failed"]);

    return { saved: true, updatedAt: new Date().toISOString() };
  }

  assertLocalFallbackAllowed();
  const tokenRow = db.find("vendor_onboarding_tokens", "token_hash", tokenHash);
  assertTokenRecordActive(tokenRow);
  db.update("vendor_onboarding_tokens", "id", tokenRow.id, { draft_payload: draftPayload });
  return { saved: true, updatedAt: new Date().toISOString() };
}

export function validateAndNormalizeOnboardingPayload(payload, submission) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new OnboardingValidationError("Onboarding submission payload must be an object.");
  }

  const title = cleanRequiredString(payload.title || payload.mediaName, "Media / Listing Name", 2);
  const rawCat = String(payload.media_category || payload.categoryId || payload.media_type || submission.media_type || "")
    .trim()
    .toLowerCase();
  const categoryId = VALID_CATEGORY_IDS.has(rawCat) ? rawCat : cleanOptionalString(payload.categoryId, 60).toLowerCase() || "outdoor";
  const categoryObj = MARKETPLACE_CATEGORIES.find((c) => c.id === categoryId);
  const mediaType = cleanRequiredString(
    payload.media_type || categoryObj?.name || submission.media_type || "Outdoor",
    "Media Category"
  );
  const subcategory = cleanOptionalString(payload.subcategory || payload.primaryOption, 120);
  const description = cleanRequiredString(payload.description, "Media Description", 20);
  const parentNetwork = cleanRequiredString(
    payload.parent_network || payload.companyName || submission.business_name,
    "Business / Media Network Name",
    2
  );
  const contactName = cleanRequiredString(
    payload.contact_name || submission.name,
    "Contact Person Name",
    2
  );
  const contactEmail = cleanRequiredString(
    payload.contact_email || submission.email,
    "Contact Email"
  ).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    throw new OnboardingValidationError("Contact email must be a valid email address.");
  }
  const contactPhone = cleanRequiredString(
    payload.contact_phone || submission.phone,
    "Contact Phone"
  );
  if (!/^\d{7,15}$/.test(contactPhone.replace(/\D/g, ""))) {
    throw new OnboardingValidationError("Contact phone must contain 7 to 15 digits.");
  }

  const websiteUrl = cleanOptionalUrl(payload.website_url, "Website URL");
  const socialLinksRaw =
    payload.social_links && typeof payload.social_links === "object" ? payload.social_links : {};
  const socialLinks = {};
  for (const [k, v] of Object.entries(socialLinksRaw)) {
    if (!["instagram", "linkedin", "youtube", "twitter", "facebook"].includes(k)) continue;
    const cleanedUrl = cleanOptionalUrl(v, `Social link (${k})`);
    if (cleanedUrl) socialLinks[k] = cleanedUrl;
  }

  const geography = cleanStringArray(
    payload.geography || payload.operating_locations,
    "Operating locations",
    { required: true }
  );
  const language = cleanStringArray(payload.language || payload.languages, "Languages", {
    required: true,
    defaultValue: ["English"],
  });
  const formats = cleanStringArray(payload.formats, "Ad formats & placements", { required: true });
  const nicheTags = cleanStringArray(
    payload.niche_tags || payload.target_groups,
    "Target audience / niche tags",
    { required: false, defaultValue: ["General Audience"] }
  );

  const visibilityMetric = cleanRequiredString(
    payload.visibility_metric || payload.audience_reach,
    "Monthly / Total Audience Reach"
  );
  const reachSource = cleanOptionalString(payload.reach_source, 120) || "Vendor Audited";
  const rawPrice = cleanRawPrice(payload.raw_price);
  const priceBand = derivePriceBand(rawPrice, payload.price_band);
  const specs = cleanRequiredString(
    payload.specs || payload.placement_specifications,
    "Placement Specifications",
    5
  );

  const uploadedPhotos = cleanMediaAssets(payload.uploaded_photos, "Uploaded photo");
  const supportingDocuments = cleanMediaAssets(
    payload.supporting_documents,
    "Supporting document"
  );

  const primaryPhoto =
    cleanOptionalUrl(payload.image_url, "Primary cover image") ||
    uploadedPhotos[0]?.url ||
    null;

  const pricingPackages = cleanPricingPackages(payload.pricing_packages, rawPrice);
  const sponsorshipTiers = pricingPackages.map((p) => ({
    name: p.name,
    price: p.price,
    unit: p.unit,
    specs: p.specs,
  }));

  const categorySpecs =
    payload.category_specs && typeof payload.category_specs === "object" && !Array.isArray(payload.category_specs)
      ? payload.category_specs
      : {};

  const locationObj =
    payload.location && typeof payload.location === "object" && !Array.isArray(payload.location)
      ? {
          city: cleanOptionalString(payload.location.city, 80) || geography[0],
          state: cleanOptionalString(payload.location.state, 80),
          region: cleanOptionalString(payload.location.region, 80) || geography[1] || "India",
          display:
            cleanOptionalString(payload.location.display, 140) ||
            geography.slice(0, 2).join(" • "),
        }
      : {
          city: geography[0],
          state: "",
          region: geography[1] || "India",
          display: geography.slice(0, 2).join(" • "),
        };

  const metadata = {
    category_id: categoryId,
    subcategory,
    description,
    company_overview: cleanOptionalString(payload.company_overview, 2000),
    contact_name: contactName,
    contact_email: contactEmail,
    contact_phone: contactPhone,
    website_url: websiteUrl,
    social_links: socialLinks,
    location: locationObj,
    service_areas: cleanStringArray(payload.service_areas, "Service areas", {
      required: false,
      defaultValue: geography,
    }),
    audience_demographics: cleanOptionalString(payload.audience_demographics, 600),
    target_groups: nicheTags,
    pricing_packages: pricingPackages,
    availability: cleanOptionalString(payload.availability, 300) || "Available Immediately",
    category_specs: categorySpecs,
    additional_info: cleanOptionalString(payload.additional_info, 2000),
    uploaded_photos: uploadedPhotos,
    supporting_documents: supportingDocuments,
    vendor_submission_id: submission.id,
  };

  const listingId = `lst-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const reachDate = new Date().toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  return {
    id: listingId,
    group_id: `grp-${categoryId}`,
    owner_account_id: `vendor-${String(submission.id).replace(/[^a-zA-Z0-9]/g, "").slice(0, 24)}`,
    owner_company: parentNetwork,
    media_type: mediaType,
    title,
    parent_network: parentNetwork,
    specs,
    image_url: primaryPhoto,
    geography,
    niche_tags: nicheTags,
    language,
    formats,
    visibility_metric: visibilityMetric,
    reach_source: reachSource,
    reach_date: reachDate,
    price_band: priceBand,
    raw_price: rawPrice,
    sponsorship_tiers: sponsorshipTiers,
    event_date: cleanOptionalString(payload.event_date, 60) || null,
    metadata,
  };
}

export async function submitVendorOnboardingListing(rawToken, payload) {
  const tokenHash = hashOnboardingToken(rawToken);
  const session = await getVendorOnboardingSession(rawToken);
  const listingRecord = validateAndNormalizeOnboardingPayload(payload, session.submission);

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseServer();
    const { data, error } = await supabase.rpc("otz_submit_vendor_onboarding_listing", {
      p_token_hash: tokenHash,
      p_listing: listingRecord,
    });

    if (error) {
      const code = String(error.code || "");
      const msg = String(error.message || "");
      if (code === "P0002") {
        throw new OnboardingNotFoundError("Onboarding link not found.");
      }
      if (code === "23505" || /already been used/i.test(msg)) {
        throw new OnboardingGoneError("This onboarding link has already been used.");
      }
      if (code === "42501" || /revoked/i.test(msg)) {
        throw new OnboardingGoneError("This onboarding link has been revoked.");
      }
      if (code === "22023" && /expired/i.test(msg)) {
        throw new OnboardingGoneError("This onboarding link has expired.");
      }
      if (code === "22023" || code === "23514" || code === "22003") {
        throw new OnboardingValidationError(msg || "Listing validation failed.");
      }
      console.error("otz_submit_vendor_onboarding_listing RPC error:", msg || error);
      throw new OnboardingUnavailableError("Failed to save completed vendor listing.");
    }

    const row = Array.isArray(data) ? data[0] : data;
    return row;
  }

  assertLocalFallbackAllowed();
  const tokenRow = db.find("vendor_onboarding_tokens", "token_hash", tokenHash);
  assertTokenRecordActive(tokenRow);
  const nowIso = new Date().toISOString();
  const createdListing = db.insert("listings", {
    ...listingRecord,
    vendor_submission_id: session.submission.id,
    owner_user_id: null,
    state: "submitted",
    verified: false,
    is_otz_original: false,
    rejection_reason: null,
  });
  db.update("vendor_onboarding_tokens", "id", tokenRow.id, {
    used_at: nowIso,
    submitted_listing_id: createdListing.id,
    draft_payload: {},
  });
  db.update("vendor_submissions", "id", session.submission.id, {
    status: "Listing Submitted",
    onboarding_status: "submitted",
    completed_listing_id: createdListing.id,
  });
  return createdListing;
}
