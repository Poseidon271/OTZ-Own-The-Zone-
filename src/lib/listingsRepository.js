import "server-only";
import crypto from "crypto";
import { db } from "./db.js";
import { isProduction, isValidUuid } from "./envServer.js";
import {
  getSupabasePublicServer,
  getSupabaseServer,
  isServerSupabaseConfigured,
} from "./supabaseServer.js";

const MAX_NUMERIC_12_2 = 9999999999.99;
const DECIMAL_PRICE_REGEX = /^\d+(?:\.\d{1,2})?$/;
const CONFLICT_CHECK_CHUNK_SIZE = 100;

const LISTING_SELECT_COLUMNS = [
  "id",
  "group_id",
  "owner_account_id",
  "owner_user_id",
  "owner_company",
  "vendor_submission_id",
  "media_type",
  "title",
  "parent_network",
  "specs",
  "image_url",
  "geography",
  "niche_tags",
  "language",
  "formats",
  "visibility_metric",
  "reach_source",
  "reach_date",
  "price_band",
  "raw_price",
  "sponsorship_tiers",
  "event_date",
  "state",
  "verified",
  "is_otz_original",
  "rejection_reason",
  "changes_requested_reason",
  "reviewed_by",
  "reviewed_at",
  "resubmitted_at",
  "review_history",
  "notification_status",
  "notification_error",
  "notification_sent_at",
  "metadata",
  "created_at",
  "updated_at",
].join(",");

export class ListingsUnavailableError extends Error {
  constructor(message = "Listings database is temporarily unavailable.", status = 503) {
    super(message);
    this.name = "ListingsUnavailableError";
    this.status = status;
  }
}

export class ListingValidationError extends Error {
  constructor(message = "Invalid listing input.", details = null) {
    super(message);
    this.name = "ListingValidationError";
    this.status = 400;
    this.details = details;
  }
}

export class ListingNotFoundError extends Error {
  constructor(message = "Listing not found.") {
    super(message);
    this.name = "ListingNotFoundError";
    this.status = 404;
  }
}

export class ListingConflictError extends Error {
  constructor(message = "Listing ID already exists.", details = null) {
    super(message);
    this.name = "ListingConflictError";
    this.status = 409;
    this.details = details;
  }
}

function toSafeArray(value) {
  return Array.isArray(value) ? value : [];
}

function toSafeObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function normalizeRawPrice(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function normalizeListingRecord(row) {
  if (!row || typeof row !== "object") {
    return null;
  }

  const { search_vector: _searchVector, ...rest } = row;

  return {
    ...rest,
    id: row.id !== null && row.id !== undefined ? String(row.id) : "",
    raw_price: normalizeRawPrice(row.raw_price),
    geography: toSafeArray(row.geography),
    niche_tags: toSafeArray(row.niche_tags),
    language: toSafeArray(row.language),
    formats: toSafeArray(row.formats),
    sponsorship_tiers: toSafeArray(row.sponsorship_tiers),
    metadata: toSafeObject(row.metadata),
  };
}

function assertLocalFallbackAllowed() {
  if (isProduction()) {
    throw new ListingsUnavailableError(
      "Listings database is unavailable because Supabase is not configured in production.",
      503
    );
  }
}

function getSupabaseReadClient(useAdminClient = false) {
  try {
    return useAdminClient ? getSupabaseServer() : getSupabasePublicServer();
  } catch (err) {
    console.error("Failed to initialize Supabase listings client:", err?.message || err);
    throw new ListingsUnavailableError("Listings database is temporarily unavailable.", 503);
  }
}

function sanitizePublicListing(row) {
  if (!row || typeof row !== "object") return row;
  const meta =
    row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? { ...row.metadata }
      : {};
  delete meta.contact_email;
  delete meta.contact_phone;
  delete meta.contact_name;
  delete meta.supporting_documents;
  delete meta.admin_review_notes;
  delete meta.last_requested_fields;
  delete meta.last_owner_response;

  return {
    ...row,
    metadata: meta,
    review_history: undefined,
    notification_error: undefined,
    notification_recipient: undefined,
  };
}

/**
 * Fetches all published listings.
 * Uses public anon Supabase client + RLS in Supabase mode, or FileDb in local dev only.
 */
export async function getPublishedListings() {
  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseReadClient(false);
    const { data, error } = await supabase
      .from("listings")
      .select(LISTING_SELECT_COLUMNS)
      .eq("state", "published")
      .order("created_at", { ascending: false })
      .order("id", { ascending: true });

    if (error) {
      console.error("Supabase getPublishedListings query failed:", error.message || error);
      throw new ListingsUnavailableError("Listings database is temporarily unavailable.", 503);
    }

    return (data || []).map(normalizeListingRecord).filter(Boolean).map(sanitizePublicListing);
  }

  assertLocalFallbackAllowed();
  const rows = db.get("listings", (listing) => listing.state === "published") || [];
  return rows.map(normalizeListingRecord).filter(Boolean).map(sanitizePublicListing);
}

/**
 * Fetches a single published listing by ID.
 * Returns null if the listing does not exist or is not published.
 */
export async function getListingById(id) {
  const cleanId = typeof id === "string" || typeof id === "number" ? String(id).trim() : "";
  if (!cleanId) {
    return null;
  }

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseReadClient(false);
    const { data, error } = await supabase
      .from("listings")
      .select(LISTING_SELECT_COLUMNS)
      .eq("id", cleanId)
      .eq("state", "published")
      .maybeSingle();

    if (error) {
      console.error("Supabase getListingById query failed:", error.message || error);
      throw new ListingsUnavailableError("Listings database is temporarily unavailable.", 503);
    }

    return sanitizePublicListing(normalizeListingRecord(data));
  }

  assertLocalFallbackAllowed();
  const listing = db.find("listings", "id", cleanId);
  if (!listing || listing.state !== "published") {
    return null;
  }

  return sanitizePublicListing(normalizeListingRecord(listing));
}

/**
 * Fetches all listings across moderation states for authorized server-side admin endpoints ONLY.
 * Never call without prior server-side getSessionUser + isAdminOrOps authorization.
 */
export async function getAllListingsForAdmin() {
  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseReadClient(true);
    const { data, error } = await supabase
      .from("listings")
      .select(LISTING_SELECT_COLUMNS)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true });

    if (error) {
      console.error("Supabase getAllListingsForAdmin query failed:", error.message || error);
      throw new ListingsUnavailableError("Listings database is temporarily unavailable.", 503);
    }

    return (data || []).map(normalizeListingRecord).filter(Boolean);
  }

  assertLocalFallbackAllowed();
  const rows = db.get("listings") || [];
  return rows.map(normalizeListingRecord).filter(Boolean);
}

/**
 * Fetches all listings owned by the authenticated host user across moderation states.
 * Ownership filters strictly by server-verified user.id / user.account_id.
 */
export async function getHostListingsForUser(user) {
  if (!user || typeof user !== "object") {
    return [];
  }

  const userId =
    typeof user.id === "string" && isValidUuid(user.id) ? user.id.trim() : null;
  const accountId =
    typeof user.account_id === "string" || typeof user.account_id === "number"
      ? String(user.account_id).trim()
      : typeof user.id === "string" && user.id.trim()
      ? user.id.trim()
      : null;

  if (!userId && !accountId) {
    return [];
  }

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseReadClient(true);
    const byId = new Map();

    if (userId) {
      const { data: userRows, error: userErr } = await supabase
        .from("listings")
        .select(LISTING_SELECT_COLUMNS)
        .eq("owner_user_id", userId)
        .order("created_at", { ascending: false });

      if (userErr) {
        console.error("Supabase getHostListingsForUser(user) failed:", userErr.message || userErr);
        throw new ListingsUnavailableError("Listings database is temporarily unavailable.", 503);
      }
      for (const row of userRows || []) {
        const normalized = normalizeListingRecord(row);
        if (normalized?.id) byId.set(normalized.id, normalized);
      }
    }

    if (accountId) {
      const { data: accRows, error: accErr } = await supabase
        .from("listings")
        .select(LISTING_SELECT_COLUMNS)
        .eq("owner_account_id", accountId)
        .order("created_at", { ascending: false });

      if (accErr) {
        console.error("Supabase getHostListingsForUser(account) failed:", accErr.message || accErr);
        throw new ListingsUnavailableError("Listings database is temporarily unavailable.", 503);
      }
      for (const row of accRows || []) {
        const normalized = normalizeListingRecord(row);
        if (normalized?.id) byId.set(normalized.id, normalized);
      }
    }

    return [...byId.values()].sort(
      (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
    );
  }

  assertLocalFallbackAllowed();
  const rows =
    db.get(
      "listings",
      (listing) =>
        (accountId && listing.owner_account_id === accountId) ||
        (userId && listing.owner_user_id === userId)
    ) || [];

  return rows
    .map(normalizeListingRecord)
    .filter(Boolean)
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
}

function validateNonEmptyString(value, fieldName) {
  if (typeof value !== "string" || !value.trim()) {
    throw new ListingValidationError(`Missing or invalid mandatory field: ${fieldName}.`);
  }
  return value.trim();
}

function validateOptionalString(value, fieldName) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (typeof value !== "string") {
    throw new ListingValidationError(`Invalid string value for ${fieldName}.`);
  }
  const trimmed = value.trim();
  return trimmed || null;
}

function validateSafeImageUrl(value) {
  const cleaned = validateOptionalString(value, "image_url");
  if (!cleaned) return null;
  if (cleaned.startsWith("/")) {
    if (cleaned.startsWith("//")) {
      throw new ListingValidationError("image_url must be a safe relative path or https/http URL.");
    }
    return cleaned;
  }
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch (_) {
    throw new ListingValidationError("image_url must be a valid URL or /images path.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ListingValidationError("image_url protocol must be https or http.");
  }
  return cleaned;
}

function validateStringArray(value, fieldName, { required = true, defaultValue = [] } = {}) {
  if (!required && (value === undefined || value === null)) {
    return [...defaultValue];
  }
  if (!Array.isArray(value)) {
    throw new ListingValidationError(`${fieldName} must be an array of non-empty strings.`);
  }
  const cleaned = [];
  for (const element of value) {
    if (typeof element !== "string" || !element.trim()) {
      throw new ListingValidationError(
        `${fieldName} must contain only non-empty string values.`
      );
    }
    cleaned.push(element.trim());
  }
  if (required && cleaned.length === 0) {
    throw new ListingValidationError(`${fieldName} must contain at least one item.`);
  }
  return cleaned;
}

function validateStrictRawPrice(value) {
  if (value === undefined || value === null || value === "") {
    throw new ListingValidationError("raw_price is required and must be a non-negative number.");
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0 || value > MAX_NUMERIC_12_2) {
      throw new ListingValidationError(
        `raw_price must be a finite number between 0 and ${MAX_NUMERIC_12_2}.`
      );
    }
    if (Math.abs(value * 100 - Math.round(value * 100)) >= 1e-6) {
      throw new ListingValidationError("raw_price may have at most 2 decimal places.");
    }
    return Number(value.toFixed(2));
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!DECIMAL_PRICE_REGEX.test(trimmed)) {
      throw new ListingValidationError(
        "raw_price must be a valid non-negative number with up to 2 decimal places."
      );
    }
    const numeric = Number(trimmed);
    if (!Number.isFinite(numeric) || numeric < 0 || numeric > MAX_NUMERIC_12_2) {
      throw new ListingValidationError(
        `raw_price must be between 0 and ${MAX_NUMERIC_12_2}.`
      );
    }
    return numeric;
  }
  throw new ListingValidationError("raw_price must be a numeric value.");
}

function validateOptionalMetadata(value) {
  if (value === undefined || value === null) {
    return {};
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ListingValidationError("metadata must be a JSON object.");
  }
  return value;
}

function generateListingId() {
  return `lst-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

function mapSupabaseRpcError(error, contextMessage) {
  const code = error?.code || "";
  const message = error?.message || "";
  if (code === "P0002" || /Listing not found/i.test(message)) {
    return new ListingNotFoundError("Listing not found.");
  }
  if (code === "23505") {
    return new ListingConflictError("Listing ID already exists.");
  }
  if (code === "22023" || code === "23514" || code === "22P02" || code === "22003") {
    return new ListingValidationError(message || "Listing failed database validation.");
  }
  console.error(`${contextMessage}:`, message || error);
  return new ListingsUnavailableError(
    "Listings database or audit log service is temporarily unavailable.",
    503
  );
}

function validateOptionalHttpsUrl(value, fieldName) {
  const cleaned = validateOptionalString(value, fieldName);
  if (!cleaned) return null;
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new ListingValidationError(`${fieldName} must be a valid URL.`);
  }
  if (parsed.protocol !== "https:") {
    throw new ListingValidationError(`${fieldName} must use https://.`);
  }
  return cleaned;
}

function sanitizeMetadataAssets(value, fieldName) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new ListingValidationError(`${fieldName} must be an array.`);
  }
  return value
    .filter((item) => item && typeof item === "object" && typeof item.url === "string" && item.url.trim())
    .slice(0, 12)
    .map((item) => ({
      name: String(item.name || "asset").slice(0, 140),
      path: String(item.path || "").slice(0, 300),
      url: String(item.url).trim().slice(0, 1000),
      bucket: String(item.bucket || "vendor-media").slice(0, 60),
      size: Number(item.size || 0) || 0,
      mimeType: String(item.mimeType || "").slice(0, 80),
    }));
}

function sanitizePricingPackages(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new ListingValidationError("pricing_packages must be an array.");
  }
  return value.slice(0, 20).map((pkg, idx) => {
    if (!pkg || typeof pkg !== "object") {
      throw new ListingValidationError(`Package #${idx + 1} must be an object.`);
    }
    const name = validateNonEmptyString(pkg.name, `Package #${idx + 1} name`);
    const price = validateStrictRawPrice(pkg.price);
    return {
      name,
      specs: validateOptionalString(pkg.specs, `Package #${idx + 1} specs`) || "",
      price,
      unit: validateOptionalString(pkg.unit, `Package #${idx + 1} billing period`) || "per campaign",
    };
  });
}

/**
 * Validates and creates a host-submitted listing atomically with an audit log entry.
 * Ownership and moderation fields are strictly server-derived; client overrides are ignored.
 */
export async function createListing(record, actorUser = null) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new ListingValidationError("Listing payload must be an object.");
  }
  if (!actorUser || typeof actorUser !== "object") {
    throw new ListingValidationError("Authenticated host session is required.");
  }

  const actorId = typeof actorUser.id === "string" || typeof actorUser.id === "number"
    ? String(actorUser.id).trim()
    : "";
  const ownerAccountId =
    typeof actorUser.account_id === "string" || typeof actorUser.account_id === "number"
      ? String(actorUser.account_id).trim()
      : actorId;

  if (!actorId || !ownerAccountId) {
    throw new ListingValidationError("Valid server-derived host account is required.");
  }

  const ownerUserId = isValidUuid(actorUser.id) ? actorUser.id.trim() : null;
  const ownerCompany = validateOptionalString(actorUser.company, "owner_company");

  const defaultReachDate = new Date().toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  const rawMeta = validateOptionalMetadata(record.metadata);
  const websiteUrl = validateOptionalHttpsUrl(rawMeta.website_url, "Website URL");
  const rawSocial =
    rawMeta.social_links && typeof rawMeta.social_links === "object" && !Array.isArray(rawMeta.social_links)
      ? rawMeta.social_links
      : {};
  const socialLinks = {};
  for (const key of ["instagram", "linkedin", "youtube"]) {
    const cleanedSocial = validateOptionalHttpsUrl(rawSocial[key], `${key} URL`);
    if (cleanedSocial) socialLinks[key] = cleanedSocial;
  }

  const contactEmail =
    validateOptionalString(rawMeta.contact_email, "Contact email") ||
    (actorUser.email ? String(actorUser.email).trim().toLowerCase() : null);
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    throw new ListingValidationError("Work email must be a valid email address.");
  }

  const contactPhone =
    validateOptionalString(rawMeta.contact_phone, "Contact phone") ||
    (actorUser.phone ? String(actorUser.phone).trim() : null);
  if (contactPhone && !/^\d{7,15}$/.test(contactPhone.replace(/\D/g, ""))) {
    throw new ListingValidationError("Contact phone must contain 7 to 15 digits.");
  }

  const uploadedPhotos = sanitizeMetadataAssets(rawMeta.uploaded_photos, "uploaded_photos");
  const supportingDocs = sanitizeMetadataAssets(rawMeta.supporting_documents, "supporting_documents");
  const pricingPackages = sanitizePricingPackages(rawMeta.pricing_packages);

  if (
    rawMeta.availability === "Available from a Specific Date" &&
    !validateOptionalString(rawMeta.available_from_date, "available_from_date")
  ) {
    throw new ListingValidationError("Please specify an available-from date.");
  }

  const normalizedMeta = {
    ...rawMeta,
    ...(websiteUrl ? { website_url: websiteUrl } : {}),
    ...(Object.keys(socialLinks).length > 0 ? { social_links: socialLinks } : {}),
    ...(contactEmail ? { contact_email: contactEmail.toLowerCase() } : {}),
    ...(validateOptionalString(rawMeta.contact_name, "contact_name") || actorUser.name
      ? { contact_name: validateOptionalString(rawMeta.contact_name, "contact_name") || String(actorUser.name).trim() }
      : {}),
    ...(contactPhone ? { contact_phone: contactPhone } : {}),
    ...(uploadedPhotos.length > 0 ? { uploaded_photos: uploadedPhotos } : {}),
    ...(supportingDocs.length > 0 ? { supporting_documents: supportingDocs } : {}),
    ...(pricingPackages.length > 0 ? { pricing_packages: pricingPackages } : {}),
  };

  const sponsorships =
    pricingPackages.length > 0
      ? pricingPackages
      : validateStringArray(record.sponsorship_tiers, "sponsorship_tiers", {
          required: false,
          defaultValue: [],
        });

  const payload = {
    id: generateListingId(),
    group_id: validateOptionalString(record.group_id, "group_id"),
    owner_account_id: ownerAccountId,
    owner_user_id: ownerUserId,
    owner_company: ownerCompany,
    media_type: validateNonEmptyString(record.media_type, "media_type"),
    title: validateNonEmptyString(record.title, "title"),
    parent_network: validateNonEmptyString(record.parent_network, "parent_network"),
    specs: validateOptionalString(record.specs, "specs") || "",
    image_url: validateSafeImageUrl(record.image_url) || uploadedPhotos[0]?.url || null,
    geography: validateStringArray(record.geography, "geography", { required: true }),
    niche_tags: validateStringArray(record.niche_tags, "niche_tags", { required: true }),
    language: validateStringArray(record.language, "language", {
      required: false,
      defaultValue: ["English"],
    }),
    formats: validateStringArray(record.formats, "formats", { required: true }),
    visibility_metric: validateNonEmptyString(record.visibility_metric, "visibility_metric"),
    reach_source: validateNonEmptyString(record.reach_source, "reach_source"),
    reach_date: validateOptionalString(record.reach_date, "reach_date") || defaultReachDate,
    price_band: validateNonEmptyString(record.price_band, "price_band"),
    raw_price: validateStrictRawPrice(record.raw_price),
    sponsorship_tiers: sponsorships,
    event_date: validateOptionalString(record.event_date, "event_date"),
    state: "submitted",
    verified: false,
    is_otz_original: false,
    rejection_reason: null,
    metadata: normalizedMeta,
  };

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseReadClient(true);
    const { data, error } = await supabase.rpc("otz_create_listing_with_audit", {
      p_listing: payload,
      p_actor_id: actorId,
    });

    if (error) {
      throw mapSupabaseRpcError(error, "Supabase createListing RPC failed");
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      console.error("Supabase createListing RPC returned empty payload.");
      throw new ListingsUnavailableError(
        "Listing creation failed because database returned no record.",
        503
      );
    }

    return normalizeListingRecord(row);
  }

  assertLocalFallbackAllowed();
  const inserted = db.insert("listings", payload);
  try {
    db.insert("audit_logs", {
      actor_id: actorId,
      action: "submit_host_listing",
      entity: "listings",
      entity_id: inserted.id,
      before: null,
      after: inserted.id,
      timestamp: new Date().toISOString(),
    });
  } catch (auditErr) {
    try {
      db.delete("listings", "id", inserted.id);
    } catch (_) {}
    throw auditErr;
  }

  return normalizeListingRecord(inserted);
}

/**
 * Moderates an operational listing (under_review / changes_requested / publish / reject) atomically with audit logging.
 * Protected ownership and non-moderation fields cannot be mutated here.
 */
export async function updateListingModeration(id, updates, actorUser = null) {
  const cleanId = validateNonEmptyString(typeof id === "number" ? String(id) : id, "id");
  if (!updates || typeof updates !== "object" || Array.isArray(updates)) {
    throw new ListingValidationError("Moderation updates payload must be an object.");
  }

  const allowedKeys = new Set(["state", "action", "rejection_reason", "changes_requested_reason", "reason", "verified"]);
  for (const key of Object.keys(updates)) {
    if (!allowedKeys.has(key)) {
      throw new ListingValidationError(
        `Field "${key}" cannot be modified via moderation updates.`
      );
    }
  }

  const actionMap = {
    publish: "published",
    reject: "rejected",
    review: "under_review",
    "request-changes": "changes_requested",
  };

  const requestedState =
    updates.state ||
    actionMap[updates.action] ||
    "";

  const auditActionMap = {
    published: "publish_listing",
    rejected: "reject_listing",
    under_review: "review_listing",
    changes_requested: "request_listing_changes",
  };

  if (!auditActionMap[requestedState]) {
    throw new ListingValidationError(
      'Invalid moderation state. Expected "published", "rejected", "under_review", or "changes_requested".'
    );
  }

  const actorId =
    actorUser && (typeof actorUser.id === "string" || typeof actorUser.id === "number")
      ? String(actorUser.id).trim()
      : "";
  if (!actorId) {
    throw new ListingValidationError("Authenticated admin actor is required.");
  }

  const nextVerified = requestedState === "published";
  if (updates.verified !== undefined && updates.verified !== nextVerified) {
    throw new ListingValidationError(
      `verified must be ${nextVerified} when state is "${requestedState}".`
    );
  }

  let nextReason = null;
  if (requestedState === "rejected") {
    nextReason = validateNonEmptyString(updates.rejection_reason ?? updates.reason, "rejection_reason");
  } else if (requestedState === "changes_requested") {
    nextReason = validateNonEmptyString(
      updates.changes_requested_reason ?? updates.reason ?? updates.rejection_reason,
      "changes_requested_reason"
    );
  }

  const auditAction = auditActionMap[requestedState];

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseReadClient(true);
    const { data, error } = await supabase.rpc("otz_moderate_listing_with_audit", {
      p_id: cleanId,
      p_state: requestedState,
      p_verified: nextVerified,
      p_rejection_reason: nextReason,
      p_actor_id: actorId,
      p_action: auditAction,
    });

    if (error) {
      throw mapSupabaseRpcError(error, "Supabase updateListingModeration RPC failed");
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      console.error("Supabase updateListingModeration RPC returned empty payload.");
      throw new ListingsUnavailableError(
        "Listing moderation failed because database returned no record.",
        503
      );
    }

    return normalizeListingRecord(row);
  }

  assertLocalFallbackAllowed();
  const existing = db.find("listings", "id", cleanId);
  if (!existing) {
    throw new ListingNotFoundError("Listing not found.");
  }

  const beforeState = {
    state: existing.state,
    verified: existing.verified,
    rejection_reason: existing.rejection_reason || null,
    changes_requested_reason: existing.changes_requested_reason || null,
  };

  const updated = db.update("listings", "id", cleanId, {
    state: requestedState,
    verified: nextVerified,
    rejection_reason: requestedState === "rejected" ? nextReason : null,
    changes_requested_reason: requestedState === "changes_requested" ? nextReason : null,
    reviewed_at: new Date().toISOString(),
  });

  try {
    db.insert("audit_logs", {
      actor_id: actorId,
      action: auditAction,
      entity: "listings",
      entity_id: cleanId,
      before: beforeState,
      after: {
        state: updated.state,
        verified: updated.verified,
        rejection_reason: updated.rejection_reason,
        changes_requested_reason: updated.changes_requested_reason,
      },
      timestamp: new Date().toISOString(),
    });
  } catch (auditErr) {
    try {
      db.update("listings", "id", cleanId, beforeState);
    } catch (_) {}
    throw auditErr;
  }

  return normalizeListingRecord(updated);
}

/**
 * Allows an authorized administrator to edit listing fields prior to or during review
 * with full validation and audit logging. Ownership and moderation state are unchanged.
 */
export async function updateListingDetailsByAdmin(id, updates, actorUser = null) {
  const cleanId = validateNonEmptyString(typeof id === "number" ? String(id) : id, "id");
  if (!updates || typeof updates !== "object" || Array.isArray(updates)) {
    throw new ListingValidationError("Listing update payload must be an object.");
  }
  const actorId =
    actorUser && (typeof actorUser.id === "string" || typeof actorUser.id === "number")
      ? String(actorUser.id).trim()
      : "";
  if (!actorId) {
    throw new ListingValidationError("Authenticated admin actor is required.");
  }

  const patch = {};
  if (updates.title !== undefined) patch.title = validateNonEmptyString(updates.title, "title");
  if (updates.media_type !== undefined) patch.media_type = validateNonEmptyString(updates.media_type, "media_type");
  if (updates.parent_network !== undefined) patch.parent_network = validateNonEmptyString(updates.parent_network, "parent_network");
  if (updates.owner_company !== undefined) patch.owner_company = validateOptionalString(updates.owner_company, "owner_company");
  if (updates.specs !== undefined) patch.specs = validateOptionalString(updates.specs, "specs") || "";
  if (updates.image_url !== undefined) patch.image_url = validateSafeImageUrl(updates.image_url);
  if (updates.geography !== undefined) patch.geography = validateStringArray(updates.geography, "geography", { required: true });
  if (updates.niche_tags !== undefined) patch.niche_tags = validateStringArray(updates.niche_tags, "niche_tags", { required: false, defaultValue: [] });
  if (updates.language !== undefined) patch.language = validateStringArray(updates.language, "language", { required: true });
  if (updates.formats !== undefined) patch.formats = validateStringArray(updates.formats, "formats", { required: true });
  if (updates.visibility_metric !== undefined) patch.visibility_metric = validateNonEmptyString(updates.visibility_metric, "visibility_metric");
  if (updates.reach_source !== undefined) patch.reach_source = validateNonEmptyString(updates.reach_source, "reach_source");
  if (updates.reach_date !== undefined) patch.reach_date = validateOptionalString(updates.reach_date, "reach_date");
  if (updates.price_band !== undefined) patch.price_band = validateNonEmptyString(updates.price_band, "price_band");
  if (updates.raw_price !== undefined) patch.raw_price = validateStrictRawPrice(updates.raw_price);
  if (updates.sponsorship_tiers !== undefined) {
    if (!Array.isArray(updates.sponsorship_tiers)) {
      throw new ListingValidationError("sponsorship_tiers must be an array.");
    }
    patch.sponsorship_tiers = updates.sponsorship_tiers;
  }
  if (updates.event_date !== undefined) patch.event_date = validateOptionalString(updates.event_date, "event_date");

  if (Object.keys(patch).length === 0 && updates.metadata === undefined) {
    throw new ListingValidationError("No editable listing fields provided.");
  }

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseReadClient(true);
    const { data: existing, error: fetchErr } = await supabase
      .from("listings")
      .select(LISTING_SELECT_COLUMNS)
      .eq("id", cleanId)
      .maybeSingle();

    if (fetchErr) {
      throw new ListingsUnavailableError("Failed to load listing for editing.", 503);
    }
    if (!existing) {
      throw new ListingNotFoundError("Listing not found.");
    }

    if (updates.metadata !== undefined) {
      const validatedMeta = validateOptionalMetadata(updates.metadata);
      patch.metadata = {
        ...toSafeObject(existing.metadata),
        ...validatedMeta,
      };
    }

    const { data: updated, error: updErr } = await supabase
      .from("listings")
      .update(patch)
      .eq("id", cleanId)
      .select(LISTING_SELECT_COLUMNS)
      .single();

    if (updErr || !updated) {
      throw new ListingsUnavailableError("Failed to update listing details.", 503);
    }

    await supabase.from("audit_logs").insert([
      {
        actor_id: actorId,
        action: "update_listing_details",
        entity: "listings",
        entity_id: cleanId,
        before: {
          title: existing.title,
          media_type: existing.media_type,
          raw_price: existing.raw_price,
        },
        after: {
          title: updated.title,
          media_type: updated.media_type,
          raw_price: updated.raw_price,
          updated_fields: Object.keys(patch),
        },
      },
    ]);

    return normalizeListingRecord(updated);
  }

  assertLocalFallbackAllowed();
  const existing = db.find("listings", "id", cleanId);
  if (!existing) throw new ListingNotFoundError("Listing not found.");
  if (updates.metadata !== undefined) {
    const validatedMeta = validateOptionalMetadata(updates.metadata);
    patch.metadata = { ...toSafeObject(existing.metadata), ...validatedMeta };
  }
  const updated = db.update("listings", "id", cleanId, patch);
  return normalizeListingRecord(updated);
}

/**
 * Validates and atomically bulk-inserts admin CSV listings with a single audit log entry.
 * Rejects duplicate IDs within the batch and conflicts against existing database IDs.
 */
export async function bulkInsertListings(records, actorUser = null) {
  if (!Array.isArray(records) || records.length === 0) {
    throw new ListingValidationError("Bulk import requires a non-empty array of listings.");
  }
  if (!actorUser || typeof actorUser !== "object") {
    throw new ListingValidationError("Authenticated admin actor is required.");
  }

  const actorId =
    typeof actorUser.id === "string" || typeof actorUser.id === "number"
      ? String(actorUser.id).trim()
      : "";
  if (!actorId) {
    throw new ListingValidationError("Authenticated admin actor ID is required.");
  }

  const ownerAccountId =
    typeof actorUser.account_id === "string" && actorUser.account_id.trim()
      ? actorUser.account_id.trim()
      : "acc-ops-1";
  const ownerUserId = isValidUuid(actorUser.id) ? actorUser.id.trim() : null;
  const defaultReachDate = new Date().toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  const seenIds = new Set();
  const explicitIds = [];
  const validatedBatch = [];

  for (let idx = 0; idx < records.length; idx++) {
    const item = records[idx];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new ListingValidationError(`Bulk record at index ${idx} must be an object.`);
    }

    let finalId;
    if (item.id !== undefined && item.id !== null) {
      finalId = validateNonEmptyString(String(item.id), `records[${idx}].id`);
      explicitIds.push(finalId);
    } else {
      finalId = generateListingId();
    }

    if (seenIds.has(finalId)) {
      throw new ListingValidationError(`Duplicate listing ID "${finalId}" within import batch.`);
    }
    seenIds.add(finalId);

    validatedBatch.push({
      id: finalId,
      group_id: validateOptionalString(item.group_id, "group_id"),
      owner_account_id: ownerAccountId,
      owner_user_id: ownerUserId,
      owner_company: validateOptionalString(item.owner_company, "owner_company"),
      media_type: validateNonEmptyString(item.media_type, "media_type"),
      title: validateNonEmptyString(item.title, "title"),
      parent_network: validateNonEmptyString(item.parent_network, "parent_network"),
      specs: validateOptionalString(item.specs, "specs"),
      image_url: validateSafeImageUrl(item.image_url),
      geography: validateStringArray(item.geography, "geography", { required: true }),
      niche_tags: validateStringArray(item.niche_tags, "niche_tags", {
        required: false,
        defaultValue: ["FMCG"],
      }),
      language: validateStringArray(item.language, "language", {
        required: false,
        defaultValue: ["English"],
      }),
      formats: validateStringArray(item.formats, "formats", { required: true }),
      visibility_metric: validateNonEmptyString(item.visibility_metric, "visibility_metric"),
      reach_source: validateNonEmptyString(item.reach_source, "reach_source"),
      reach_date: validateOptionalString(item.reach_date, "reach_date") || defaultReachDate,
      price_band: validateNonEmptyString(item.price_band, "price_band"),
      raw_price: validateStrictRawPrice(item.raw_price),
      sponsorship_tiers: validateStringArray(item.sponsorship_tiers, "sponsorship_tiers", {
        required: false,
        defaultValue: [],
      }),
      event_date: validateOptionalString(item.event_date, "event_date"),
      state: "published",
      verified: true,
      is_otz_original: Boolean(item.is_otz_original === true),
      rejection_reason: null,
      metadata: validateOptionalMetadata(item.metadata),
    });
  }

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseReadClient(true);

    if (explicitIds.length > 0) {
      const conflictingIds = [];
      for (let offset = 0; offset < explicitIds.length; offset += CONFLICT_CHECK_CHUNK_SIZE) {
        const chunk = explicitIds.slice(offset, offset + CONFLICT_CHECK_CHUNK_SIZE);
        const { data: existingRows, error: conflictCheckError } = await supabase
          .from("listings")
          .select("id")
          .in("id", chunk);

        if (conflictCheckError) {
          console.error(
            "Supabase bulkInsertListings ID conflict check failed:",
            conflictCheckError.message || conflictCheckError
          );
          throw new ListingsUnavailableError(
            "Listings database is temporarily unavailable.",
            503
          );
        }

        if (Array.isArray(existingRows) && existingRows.length > 0) {
          conflictingIds.push(...existingRows.map((r) => r.id));
        }
      }

      if (conflictingIds.length > 0) {
        throw new ListingConflictError(
          `Existing listing ID conflict(s): ${conflictingIds.join(", ")}. Existing listings cannot be overwritten.`,
          { conflictingIds }
        );
      }
    }

    const { data, error } = await supabase.rpc("otz_bulk_import_listings_with_audit", {
      p_listings: validatedBatch,
      p_actor_id: actorId,
    });

    if (error) {
      throw mapSupabaseRpcError(error, "Supabase bulkInsertListings RPC failed");
    }

    const insertedRows = Array.isArray(data) ? data : data ? [data] : [];
    if (insertedRows.length !== validatedBatch.length) {
      console.error("Supabase bulkInsertListings count mismatch.");
      throw new ListingsUnavailableError(
        "Bulk import did not return the full inserted batch.",
        503
      );
    }

    return insertedRows.map(normalizeListingRecord).filter(Boolean);
  }

  assertLocalFallbackAllowed();
  const existingListings = db.get("listings") || [];
  const existingIdSet = new Set(existingListings.map((row) => String(row.id)));
  const conflicts = validatedBatch
    .map((row) => row.id)
    .filter((candidateId) => existingIdSet.has(candidateId));

  if (conflicts.length > 0) {
    throw new ListingConflictError(
      `Existing listing ID conflict(s): ${conflicts.join(", ")}. Existing listings cannot be overwritten.`,
      { conflictingIds: conflicts }
    );
  }

  const inserted = [];
  try {
    for (const row of validatedBatch) {
      inserted.push(db.insert("listings", row));
    }
    db.insert("audit_logs", {
      actor_id: actorId,
      action: "csv_bulk_import",
      entity: "listings",
      after: { count: inserted.length, ids: inserted.map((r) => r.id) },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    for (const row of inserted) {
      try {
        db.delete("listings", "id", row.id);
      } catch (_) {}
    }
    throw err;
  }

  return inserted.map(normalizeListingRecord).filter(Boolean);
}

/**
 * Fetches minimal operational listing metadata required to validate an enquiry reference.
 * Distinguishes nonexistent from unpublished records without leaking unpublished copy.
 */
export async function getListingSummaryForEnquiry(id) {
  const cleanId =
    typeof id === "string" || typeof id === "number" ? String(id).trim() : "";
  if (!cleanId) {
    return null;
  }

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseReadClient(true);
    const { data, error } = await supabase
      .from("listings")
      .select("id,title,state,owner_account_id,owner_user_id")
      .eq("id", cleanId)
      .maybeSingle();

    if (error) {
      console.error("Supabase getListingSummaryForEnquiry failed:", error.message || error);
      throw new ListingsUnavailableError("Listings database is temporarily unavailable.", 503);
    }

    if (!data) {
      return null;
    }

    return {
      id: String(data.id),
      title: String(data.title || ""),
      state: data.state || "submitted",
      owner_account_id: data.owner_account_id || null,
      owner_user_id: data.owner_user_id || null,
    };
  }

  assertLocalFallbackAllowed();
  const row = db.find("listings", "id", cleanId);
  if (!row) {
    return null;
  }

  return {
    id: String(row.id),
    title: String(row.title || ""),
    state: row.state || "submitted",
    owner_account_id: row.owner_account_id || null,
    owner_user_id: row.owner_user_id || null,
  };
}

/**
 * Fetches minimum safe fields from `public.listings` to validate cart additions
 * across all legitimate listing statuses without exposing private or moderation-only columns.
 */
export async function getListingForCartValidation(id) {
  const cleanId =
    typeof id === "string" || typeof id === "number" ? String(id).trim() : "";
  if (!cleanId) {
    return null;
  }

  const mapSafeCartRecord = (row) => {
    const meta =
      row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
        ? row.metadata
        : {};
    const rawPackages = Array.isArray(meta.pricing_packages) ? meta.pricing_packages : [];
    const pricingPackages = rawPackages
      .map((pkg) => {
        const option = String(pkg?.name || pkg?.option || "").trim();
        const price = Number(pkg?.price);
        return option && Number.isFinite(price) && price > 0 ? { option, price } : null;
      })
      .filter(Boolean);

    const rawPrice = Number(row.raw_price);
    const metaRateStatus =
      typeof meta.rate_card_status === "string"
        ? meta.rate_card_status.trim().toLowerCase()
        : typeof meta.rateCardStatus === "string"
        ? meta.rateCardStatus.trim().toLowerCase()
        : "";

    return {
      id: String(row.id),
      title: String(row.title || row.id),
      state: String(row.state || "submitted").trim().toLowerCase(),
      raw_price: Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : 0,
      media_type: String(row.media_type || ""),
      pricing_packages: pricingPackages,
      metadata_rate_status: metaRateStatus,
    };
  };

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseReadClient(true);
    const { data, error } = await supabase
      .from("listings")
      .select("id,title,state,raw_price,media_type,metadata")
      .eq("id", cleanId)
      .maybeSingle();

    if (error) {
      console.error("Supabase getListingForCartValidation failed:", error.message || error);
      throw new ListingsUnavailableError("Listings database is temporarily unavailable.", 503);
    }

    if (!data) {
      return null;
    }

    return mapSafeCartRecord(data);
  }

  assertLocalFallbackAllowed();
  const row = db.find("listings", "id", cleanId);
  if (!row) {
    return null;
  }

  return mapSafeCartRecord(row);
}

/**
 * Returns all listing IDs owned by the authenticated host using server-derived identity.
 */
export async function getHostListingIds(user) {
  if (!user || typeof user !== "object") {
    return [];
  }

  const userId = isValidUuid(user.id) ? user.id.trim() : null;
  const accountId =
    typeof user.account_id === "string" && user.account_id.trim()
      ? user.account_id.trim()
      : null;

  if (!userId && !accountId) {
    return [];
  }

  if (isServerSupabaseConfigured()) {
    const supabase = getSupabaseReadClient(true);
    const idSet = new Set();

    if (userId) {
      const { data: userOwned, error: userErr } = await supabase
        .from("listings")
        .select("id")
        .eq("owner_user_id", userId);

      if (userErr) {
        console.error("Supabase getHostListingIds(user) failed:", userErr.message || userErr);
        throw new ListingsUnavailableError("Listings database is temporarily unavailable.", 503);
      }

      for (const row of userOwned || []) {
        if (row?.id) idSet.add(String(row.id));
      }
    }

    if (accountId) {
      const { data: accOwned, error: accErr } = await supabase
        .from("listings")
        .select("id")
        .eq("owner_account_id", accountId);

      if (accErr) {
        console.error("Supabase getHostListingIds(account) failed:", accErr.message || accErr);
        throw new ListingsUnavailableError("Listings database is temporarily unavailable.", 503);
      }

      for (const row of accOwned || []) {
        if (row?.id) idSet.add(String(row.id));
      }
    }

    return [...idSet];
  }

  assertLocalFallbackAllowed();
  const rows =
    db.get(
      "listings",
      (listing) =>
        (accountId && listing.owner_account_id === accountId) ||
        (userId && listing.owner_user_id === userId)
    ) || [];

  return rows.map((row) => String(row.id));
}
