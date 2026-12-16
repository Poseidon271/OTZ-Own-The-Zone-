import "server-only";
import crypto from "node:crypto";
import { getSupabaseServer, isServerSupabaseConfigured } from "./supabaseServer.js";
import { isValidUuid } from "./envServer.js";
import {
  ListingNotFoundError,
  ListingsUnavailableError,
  ListingValidationError,
  updateListingModeration,
} from "./listingsRepository.js";
import {
  sendListingReviewOutcomeEmail,
  sendMediaOwnerMoreInfoEmail,
} from "./emailService.js";
import { resolveAppBaseUrl } from "./vendorOnboarding.js";

const DEFAULT_TOKEN_TTL_HOURS = 168;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_PHOTO_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_DOC_MIME = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export class MediaOwnerReviewError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "MediaOwnerReviewError";
    this.status = status;
  }
}

export class MediaOwnerForbiddenError extends MediaOwnerReviewError {
  constructor(message = "You do not have permission to access this listing update.") {
    super(message, 403);
    this.name = "MediaOwnerForbiddenError";
  }
}

export class MediaOwnerTokenGoneError extends MediaOwnerReviewError {
  constructor(message = "This listing update link has expired or already been used.") {
    super(message, 410);
    this.name = "MediaOwnerTokenGoneError";
  }
}

export function hashListingUpdateToken(rawToken) {
  const clean = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!clean || clean.length < 20 || !/^[A-Za-z0-9_-]+$/.test(clean)) {
    throw new MediaOwnerReviewError("Malformed listing update token.", 400);
  }
  return crypto.createHash("sha256").update(clean).digest("hex");
}

function getTokenTtlHours() {
  const parsed = Number(process.env.VENDOR_ONBOARDING_TOKEN_TTL_HOURS);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 720) {
    return parsed;
  }
  return DEFAULT_TOKEN_TTL_HOURS;
}

function assertActorCanAccessListing(listing, tokenRow, actorUser) {
  if (!actorUser) return;
  const role = String(actorUser.role || "").toLowerCase();
  if (role === "admin" || role === "ops") return;

  const expectedUserId = listing.owner_user_id || tokenRow.owner_user_id;
  if (expectedUserId && actorUser.id && String(actorUser.id) !== String(expectedUserId)) {
    throw new MediaOwnerForbiddenError(
      "This listing update link belongs to a different media owner account."
    );
  }
}

async function resolveOwnerContact(supabase, listing) {
  const meta =
    listing.metadata && typeof listing.metadata === "object" && !Array.isArray(listing.metadata)
      ? listing.metadata
      : {};
  let email =
    typeof meta.contact_email === "string" ? meta.contact_email.trim().toLowerCase() : "";
  let name =
    typeof meta.contact_name === "string" ? meta.contact_name.trim() : listing.owner_company || "";

  if ((!email || !name) && isValidUuid(listing.owner_user_id)) {
    const { data: prof } = await supabase
      .from("profiles")
      .select("email, full_name")
      .eq("id", listing.owner_user_id)
      .maybeSingle();
    if (!email && prof?.email) email = String(prof.email).trim().toLowerCase();
    if (!name && prof?.full_name) name = String(prof.full_name).trim();

    if (!email && supabase.auth?.admin?.getUserById) {
      const { data: authRes } = await supabase.auth.admin.getUserById(listing.owner_user_id);
      if (authRes?.user?.email) {
        email = String(authRes.user.email).trim().toLowerCase();
      }
      if (!name && authRes?.user?.user_metadata?.name) {
        name = String(authRes.user.user_metadata.name).trim();
      }
    }
  }

  return {
    email,
    name: name || listing.owner_company || "Media Partner",
  };
}

function sanitizeListingForOwner(listing) {
  const meta =
    listing.metadata && typeof listing.metadata === "object" && !Array.isArray(listing.metadata)
      ? { ...listing.metadata }
      : {};
  // Never expose internal admin notes to media owners
  delete meta.admin_review_notes;

  return {
    id: listing.id,
    title: listing.title,
    media_type: listing.media_type,
    parent_network: listing.parent_network,
    owner_company: listing.owner_company,
    specs: listing.specs || "",
    image_url: listing.image_url || "",
    geography: Array.isArray(listing.geography) ? listing.geography : [],
    niche_tags: Array.isArray(listing.niche_tags) ? listing.niche_tags : [],
    language: Array.isArray(listing.language) ? listing.language : [],
    formats: Array.isArray(listing.formats) ? listing.formats : [],
    visibility_metric: listing.visibility_metric || "",
    reach_source: listing.reach_source || "",
    price_band: listing.price_band || "",
    raw_price: listing.raw_price,
    sponsorship_tiers: Array.isArray(listing.sponsorship_tiers) ? listing.sponsorship_tiers : [],
    state: listing.state,
    changes_requested_reason: listing.changes_requested_reason || "",
    created_at: listing.created_at,
    resubmitted_at: listing.resubmitted_at,
    metadata: meta,
  };
}

async function persistNotificationResult(supabase, listingId, notification) {
  const nowIso = new Date().toISOString();
  const patch = {
    notification_status: notification?.sent ? "sent" : "failed",
    notification_error: notification?.sent
      ? null
      : notification?.error || "Email delivery failed.",
    ...(notification?.sent ? { notification_sent_at: nowIso } : {}),
  };

  const { data: updated } = await supabase
    .from("listings")
    .update(patch)
    .eq("id", listingId)
    .select("*")
    .maybeSingle();

  return updated || null;
}

export async function requestMediaOwnerMoreInfo({
  listingId,
  message,
  requestedFields = [],
  actorUser,
  baseUrl,
  emailTransport = null,
}) {
  const cleanId = typeof listingId === "string" ? listingId.trim() : "";
  if (!cleanId) {
    throw new ListingValidationError("Listing ID is required.");
  }
  const cleanMessage = typeof message === "string" ? message.trim() : "";
  if (cleanMessage.length < 5) {
    throw new ListingValidationError(
      "Please enter clear instructions describing what additional information is needed (min 5 characters)."
    );
  }
  const cleanFields = Array.isArray(requestedFields)
    ? requestedFields.map((f) => String(f || "").trim()).filter(Boolean).slice(0, 20)
    : [];

  if (!isServerSupabaseConfigured()) {
    throw new ListingsUnavailableError("Database service is not configured.", 503);
  }

  const supabase = getSupabaseServer();

  // First transition listing state atomically with audit + review_history
  const updatedListing = await updateListingModeration(
    cleanId,
    { state: "changes_requested", verified: false, changes_requested_reason: cleanMessage },
    actorUser
  );

  // Merge requested_fields into metadata for easy display
  if (cleanFields.length > 0) {
    const existingMeta =
      updatedListing.metadata && typeof updatedListing.metadata === "object"
        ? updatedListing.metadata
        : {};
    await supabase
      .from("listings")
      .update({
        metadata: {
          ...existingMeta,
          last_requested_fields: cleanFields,
        },
      })
      .eq("id", cleanId);
  }

  const ownerContact = await resolveOwnerContact(supabase, updatedListing);
  if (!ownerContact.email) {
    const notification = {
      sent: false,
      configured: true,
      provider: "validation",
      error: "No registered media owner email found for this listing.",
    };
    const finalRow = await persistNotificationResult(supabase, cleanId, notification);
    return { listing: finalRow || updatedListing, notification };
  }

  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + getTokenTtlHours() * 3600 * 1000).toISOString();
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashListingUpdateToken(rawToken);
  const actorUuid = isValidUuid(actorUser?.id) ? actorUser.id : null;

  // Revoke previous active update tokens for this listing
  await supabase
    .from("listing_update_tokens")
    .update({ revoked_at: nowIso })
    .eq("listing_id", cleanId)
    .is("used_at", null)
    .is("revoked_at", null);

  const { error: tokErr } = await supabase.from("listing_update_tokens").insert([
    {
      listing_id: cleanId,
      owner_user_id: isValidUuid(updatedListing.owner_user_id)
        ? updatedListing.owner_user_id
        : null,
      owner_account_id: updatedListing.owner_account_id || "acc-host",
      owner_email: ownerContact.email,
      token_hash: tokenHash,
      requested_message: cleanMessage,
      requested_fields: cleanFields,
      expires_at: expiresAt,
      created_by: actorUuid,
    },
  ]);

  if (tokErr) {
    console.error("Failed to create listing_update_tokens row:", tokErr.message || tokErr);
    throw new ListingsUnavailableError("Unable to issue media owner update token.", 503);
  }

  const updateUrl = `${String(baseUrl || resolveAppBaseUrl()).replace(/\/+$/, "")}/media-owner-update/${rawToken}`;
  const notification = await sendMediaOwnerMoreInfoEmail(
    {
      to: ownerContact.email,
      ownerName: ownerContact.name,
      listingTitle: updatedListing.title,
      mediaType: updatedListing.media_type,
      requestedMessage: cleanMessage,
      requestedFields: cleanFields,
      updateUrl,
      expiresAt,
    },
    emailTransport ? { transport: emailTransport } : {}
  );

  const finalRow = await persistNotificationResult(supabase, cleanId, notification);
  return { listing: finalRow || updatedListing, notification };
}

export async function resendMediaOwnerNotification({
  listingId,
  actorUser,
  baseUrl,
  emailTransport = null,
}) {
  const cleanId = typeof listingId === "string" ? listingId.trim() : "";
  if (!cleanId) {
    throw new ListingValidationError("Listing ID is required.");
  }
  if (!isServerSupabaseConfigured()) {
    throw new ListingsUnavailableError("Database service is not configured.", 503);
  }

  const supabase = getSupabaseServer();
  const { data: item, error: loadErr } = await supabase
    .from("listings")
    .select("*")
    .eq("id", cleanId)
    .maybeSingle();

  if (loadErr) {
    throw new ListingsUnavailableError("Failed to load listing for notification retry.", 503);
  }
  if (!item) {
    throw new ListingNotFoundError("Listing not found.");
  }

  const state = String(item.state || "");
  if (!["published", "rejected", "changes_requested"].includes(state)) {
    throw new ListingValidationError(
      "Notifications can only be retried for published, rejected, or changes_requested listings."
    );
  }

  const ownerContact = await resolveOwnerContact(supabase, item);
  if (!ownerContact.email) {
    throw new ListingValidationError("No media owner email address is recorded on this listing.");
  }

  const resolvedBase = String(baseUrl || resolveAppBaseUrl()).replace(/\/+$/, "");
  let notification;

  if (state === "changes_requested") {
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + getTokenTtlHours() * 3600 * 1000).toISOString();
    const rawToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = hashListingUpdateToken(rawToken);
    const actorUuid = isValidUuid(actorUser?.id) ? actorUser.id : null;
    const requestedFields = Array.isArray(item.metadata?.last_requested_fields)
      ? item.metadata.last_requested_fields
      : [];
    const requestedMessage =
      item.changes_requested_reason || "Please update your listing details and resubmit.";

    await supabase
      .from("listing_update_tokens")
      .update({ revoked_at: nowIso })
      .eq("listing_id", cleanId)
      .is("used_at", null)
      .is("revoked_at", null);

    const { error: tokErr } = await supabase.from("listing_update_tokens").insert([
      {
        listing_id: cleanId,
        owner_user_id: isValidUuid(item.owner_user_id) ? item.owner_user_id : null,
        owner_account_id: item.owner_account_id || "acc-host",
        owner_email: ownerContact.email,
        token_hash: tokenHash,
        requested_message: requestedMessage,
        requested_fields: requestedFields,
        expires_at: expiresAt,
        created_by: actorUuid,
      },
    ]);

    if (tokErr) {
      throw new ListingsUnavailableError("Unable to rotate media owner update token.", 503);
    }

    notification = await sendMediaOwnerMoreInfoEmail(
      {
        to: ownerContact.email,
        ownerName: ownerContact.name,
        listingTitle: item.title,
        mediaType: item.media_type,
        requestedMessage,
        requestedFields,
        updateUrl: `${resolvedBase}/media-owner-update/${rawToken}`,
        expiresAt,
      },
      emailTransport ? { transport: emailTransport } : {}
    );
  } else {
    notification = await sendListingReviewOutcomeEmail(
      {
        to: ownerContact.email,
        vendorName: ownerContact.name,
        listingTitle: item.title,
        state,
        reason: state === "rejected" ? item.rejection_reason : undefined,
        listingUrl: state === "published" ? `${resolvedBase}/listings/${item.id}` : undefined,
      },
      emailTransport ? { transport: emailTransport } : {}
    );
  }

  const updated = await persistNotificationResult(supabase, cleanId, notification);
  return { listing: updated || item, notification };
}

export async function getMediaOwnerUpdateSession(rawToken, actorUser = null) {
  const tokenHash = hashListingUpdateToken(rawToken);
  if (!isServerSupabaseConfigured()) {
    throw new ListingsUnavailableError("Database service is not configured.", 503);
  }

  const supabase = getSupabaseServer();
  const { data: tok, error: tokErr } = await supabase
    .from("listing_update_tokens")
    .select("*")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (tokErr) {
    throw new ListingsUnavailableError("Unable to verify listing update link.", 503);
  }
  if (!tok) {
    throw new MediaOwnerReviewError("Invalid listing update link.", 404);
  }
  if (tok.used_at) {
    throw new MediaOwnerTokenGoneError("This listing update link has already been used.");
  }
  if (tok.revoked_at) {
    throw new MediaOwnerTokenGoneError("This listing update link has been superseded or revoked.");
  }
  if (new Date(tok.expires_at).getTime() <= Date.now()) {
    throw new MediaOwnerTokenGoneError("This listing update link has expired.");
  }

  const { data: listing, error: listErr } = await supabase
    .from("listings")
    .select("*")
    .eq("id", tok.listing_id)
    .maybeSingle();

  if (listErr) {
    throw new ListingsUnavailableError("Unable to load listing details.", 503);
  }
  if (!listing) {
    throw new MediaOwnerReviewError("Associated listing not found.", 404);
  }

  assertActorCanAccessListing(listing, tok, actorUser);

  if (listing.state !== "changes_requested") {
    throw new MediaOwnerTokenGoneError("This listing is no longer awaiting updates.");
  }

  return {
    expiresAt: tok.expires_at,
    requestedMessage: tok.requested_message,
    requestedFields: Array.isArray(tok.requested_fields) ? tok.requested_fields : [],
    listing: sanitizeListingForOwner(listing),
  };
}

function cleanArray(val, label) {
  if (val === undefined) return undefined;
  const arr = Array.isArray(val)
    ? val
    : typeof val === "string"
    ? val.split(",")
    : null;
  if (!arr) throw new MediaOwnerReviewError(`${label} must be a list.`, 400);
  const cleaned = arr.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 30);
  if (cleaned.length === 0) {
    throw new MediaOwnerReviewError(`${label} requires at least one entry.`, 400);
  }
  return cleaned;
}

function cleanAssets(val, label) {
  if (val === undefined) return undefined;
  if (!Array.isArray(val)) {
    throw new MediaOwnerReviewError(`${label} must be an array.`, 400);
  }
  return val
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

function validateOptionalHttpsUrl(raw, label) {
  if (raw === undefined || raw === null) return undefined;
  const clean = String(raw).trim();
  if (!clean) return null;
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    throw new MediaOwnerReviewError(`${label} must be a valid https:// URL.`, 400);
  }
  if (parsed.protocol !== "https:") {
    throw new MediaOwnerReviewError(`${label} must use https://.`, 400);
  }
  return clean.slice(0, 500);
}

function cleanPricingPackages(val) {
  if (val === undefined) return undefined;
  if (!Array.isArray(val)) {
    throw new MediaOwnerReviewError("pricing_packages must be an array.", 400);
  }
  return val
    .filter((pkg) => pkg && typeof pkg === "object" && !Array.isArray(pkg))
    .slice(0, 20)
    .map((pkg, idx) => {
      const priceNum = Number(pkg.price ?? 0);
      if (!Number.isFinite(priceNum) || priceNum < 0) {
        throw new MediaOwnerReviewError(`Package #${idx + 1} price must be a non-negative number.`, 400);
      }
      return {
        name: String(pkg.name || `Package ${idx + 1}`).trim().slice(0, 120),
        format: String(pkg.format || "").trim().slice(0, 120),
        billing_period: String(pkg.billing_period || "Per Month").trim().slice(0, 60),
        price: Number(priceNum.toFixed(2)),
        unit_details: String(pkg.unit_details || "").trim().slice(0, 240),
        deliverables: String(pkg.deliverables || "").trim().slice(0, 500),
      };
    });
}

function cleanCategorySpecs(val) {
  if (val === undefined) return undefined;
  if (!val || typeof val !== "object" || Array.isArray(val)) {
    throw new MediaOwnerReviewError("category_specs must be an object.", 400);
  }
  const out = {};
  for (const [k, v] of Object.entries(val).slice(0, 30)) {
    const key = String(k || "").trim().slice(0, 80);
    if (!key) continue;
    const str = v === null || v === undefined ? "" : String(v).trim().slice(0, 400);
    if (str) out[key] = str;
  }
  return out;
}

export async function submitMediaOwnerUpdate(rawToken, body, actorUser = null) {
  const tokenHash = hashListingUpdateToken(rawToken);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new MediaOwnerReviewError("Update payload must be an object.", 400);
  }

  // Verify token + ownership first
  const session = await getMediaOwnerUpdateSession(rawToken, actorUser);
  const existing = session.listing;
  const existingMeta =
    existing.metadata && typeof existing.metadata === "object" && !Array.isArray(existing.metadata)
      ? existing.metadata
      : {};

  const title =
    body.title !== undefined ? String(body.title || "").trim() : existing.title;
  if (title.length < 2) {
    throw new MediaOwnerReviewError("Listing title must be at least 2 characters.", 400);
  }

  const rawPrice =
    body.raw_price !== undefined && body.raw_price !== ""
      ? Number(body.raw_price)
      : Number(existing.raw_price);
  if (!Number.isFinite(rawPrice) || rawPrice < 0 || rawPrice > 9999999999.99) {
    throw new MediaOwnerReviewError("Starting price (raw_price) must be a valid non-negative number.", 400);
  }

  const geography = cleanArray(body.geography, "Operating locations") || existing.geography;
  const language = cleanArray(body.language, "Languages") || existing.language;
  const formats = cleanArray(body.formats, "Formats") || existing.formats;
  const nicheTags = cleanArray(body.niche_tags, "Audience / niche tags") || existing.niche_tags;

  const uploadedPhotos = cleanAssets(body.uploaded_photos, "Uploaded photos");
  const supportingDocs = cleanAssets(body.supporting_documents, "Supporting documents");
  const pricingPackages = cleanPricingPackages(body.pricing_packages);
  const categorySpecs = cleanCategorySpecs(body.category_specs);

  const metaPatch = {};
  if (typeof body.description === "string") metaPatch.description = body.description.trim().slice(0, 4000);
  if (typeof body.company_overview === "string") {
    metaPatch.company_overview = body.company_overview.trim().slice(0, 4000);
  }
  if (typeof body.availability === "string") {
    metaPatch.availability = body.availability.trim().slice(0, 300);
  }
  const effectiveAvailability = metaPatch.availability ?? existingMeta.availability ?? "";
  if (typeof body.available_from_date === "string") {
    metaPatch.available_from_date = body.available_from_date.trim().slice(0, 40);
  }
  if (
    effectiveAvailability === "Available from a Specific Date" &&
    !(metaPatch.available_from_date ?? existingMeta.available_from_date)
  ) {
    throw new MediaOwnerReviewError(
      "Available from date is required when selecting 'Available from a Specific Date'.",
      400
    );
  }
  if (typeof body.contact_name === "string" && body.contact_name.trim()) {
    metaPatch.contact_name = body.contact_name.trim().slice(0, 120);
  }
  if (typeof body.contact_phone === "string") {
    metaPatch.contact_phone = body.contact_phone.trim().slice(0, 40);
  }
  const validatedWebsite = validateOptionalHttpsUrl(body.website_url, "Website URL");
  if (validatedWebsite !== undefined) {
    metaPatch.website_url = validatedWebsite;
  }
  if (body.social_links && typeof body.social_links === "object" && !Array.isArray(body.social_links)) {
    const prevSocial =
      existingMeta.social_links && typeof existingMeta.social_links === "object"
        ? existingMeta.social_links
        : {};
    const nextSocial = { ...prevSocial };
    for (const key of ["instagram", "linkedin", "youtube"]) {
      if (body.social_links[key] !== undefined) {
        nextSocial[key] = validateOptionalHttpsUrl(body.social_links[key], `${key} URL`);
      }
    }
    metaPatch.social_links = nextSocial;
  }
  if (typeof body.subcategory === "string") {
    metaPatch.subcategory = body.subcategory.trim().slice(0, 120);
  }
  if (typeof body.primary_state === "string" || body.geography !== undefined) {
    const prevLoc =
      existingMeta.location && typeof existingMeta.location === "object" ? existingMeta.location : {};
    metaPatch.location = {
      ...prevLoc,
      cities: geography,
      ...(typeof body.primary_state === "string"
        ? { state: body.primary_state.trim().slice(0, 120) }
        : {}),
    };
  }
  if (categorySpecs !== undefined) {
    metaPatch.category_specs = categorySpecs;
  }
  if (typeof body.audience_demographics === "string") {
    metaPatch.audience_demographics = body.audience_demographics.trim().slice(0, 2000);
  }
  if (body.niche_tags !== undefined) {
    metaPatch.target_groups = nicheTags;
  }
  if (pricingPackages !== undefined) {
    metaPatch.pricing_packages = pricingPackages;
  }
  if (typeof body.additional_info === "string") {
    metaPatch.additional_info = body.additional_info.trim().slice(0, 3000);
  }
  if (typeof body.owner_response_note === "string") {
    metaPatch.last_owner_response = body.owner_response_note.trim().slice(0, 2000);
  }
  if (uploadedPhotos !== undefined) metaPatch.uploaded_photos = uploadedPhotos;
  if (supportingDocs !== undefined) metaPatch.supporting_documents = supportingDocs;

  const updatesPayload = {
    title,
    media_type:
      typeof body.media_type === "string" && body.media_type.trim()
        ? body.media_type.trim()
        : existing.media_type,
    parent_network:
      typeof body.parent_network === "string" && body.parent_network.trim()
        ? body.parent_network.trim()
        : existing.parent_network,
    specs: typeof body.specs === "string" ? body.specs.trim() : existing.specs,
    image_url:
      typeof body.image_url === "string" && body.image_url.trim()
        ? body.image_url.trim()
        : uploadedPhotos?.[0]?.url || existing.image_url || null,
    geography,
    language,
    formats,
    niche_tags: nicheTags,
    visibility_metric:
      typeof body.visibility_metric === "string" && body.visibility_metric.trim()
        ? body.visibility_metric.trim()
        : existing.visibility_metric,
    reach_source:
      typeof body.reach_source === "string" && body.reach_source.trim()
        ? body.reach_source.trim()
        : existing.reach_source,
    price_band:
      typeof body.price_band === "string" && body.price_band.trim()
        ? body.price_band.trim()
        : existing.price_band,
    raw_price: Number(rawPrice.toFixed(2)),
    owner_response_note:
      typeof body.owner_response_note === "string" ? body.owner_response_note.trim() : "",
    metadata: metaPatch,
  };

  const supabase = getSupabaseServer();
  const actorId = actorUser?.id ? String(actorUser.id) : existing.id;
  const { data: updated, error: rpcErr } = await supabase.rpc(
    "otz_resubmit_listing_with_token",
    {
      p_token_hash: tokenHash,
      p_updates: updatesPayload,
      p_actor_id: actorId,
    }
  );

  if (rpcErr) {
    const msg = rpcErr.message || "Failed to resubmit listing.";
    if (rpcErr.code === "22023") {
      throw new MediaOwnerTokenGoneError(msg);
    }
    if (rpcErr.code === "P0002") {
      throw new MediaOwnerReviewError(msg, 404);
    }
    throw new ListingsUnavailableError(msg, 503);
  }

  let finalRow = Array.isArray(updated) ? updated[0] : updated;
  if (pricingPackages !== undefined && finalRow?.id) {
    const sponsorshipTiers = pricingPackages.map((p) => ({
      name: p.name,
      format: p.format,
      billing_period: p.billing_period,
      price: p.price,
      unit_details: p.unit_details,
      deliverables: p.deliverables,
    }));
    const { data: syncedRow } = await supabase
      .from("listings")
      .update({ sponsorship_tiers: sponsorshipTiers })
      .eq("id", finalRow.id)
      .select("*")
      .maybeSingle();
    if (syncedRow) finalRow = syncedRow;
  }

  return finalRow;
}

function verifyMagicBytes(buf, mimeType) {
  if (!buf || buf.length < 4) return false;
  if (mimeType === "image/jpeg") return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mimeType === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === "image/webp") {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mimeType === "application/pdf") {
    return buf.subarray(0, 4).toString("ascii") === "%PDF";
  }
  return false;
}

export async function uploadMediaOwnerAsset({ rawToken, file, kind = "photo", actorUser = null }) {
  const session = await getMediaOwnerUpdateSession(rawToken, actorUser);
  if (!file || typeof file.arrayBuffer !== "function") {
    throw new MediaOwnerReviewError("File payload is required.", 400);
  }
  if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
    throw new MediaOwnerReviewError("File must be between 1 byte and 5 MB.", 400);
  }

  const mime = String(file.type || "").toLowerCase();
  const allowed = kind === "document" ? ALLOWED_DOC_MIME : ALLOWED_PHOTO_MIME;
  if (!allowed.has(mime)) {
    throw new MediaOwnerReviewError(
      kind === "document"
        ? "Supporting documents must be PDF, JPG, PNG, or WEBP."
        : "Photos must be JPG, PNG, or WEBP.",
      400
    );
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  if (!verifyMagicBytes(bytes, mime)) {
    throw new MediaOwnerReviewError("File contents do not match its declared MIME type.", 400);
  }

  const ext = mime === "application/pdf" ? "pdf" : mime.split("/")[1].replace("jpeg", "jpg");
  const safeName = String(file.name || `upload.${ext}`).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
  const bucket = kind === "document" ? "vendor-docs" : "vendor-media";
  const objectPath = `media-owner-updates/${session.listing.id}/${Date.now()}-${crypto
    .randomBytes(4)
    .toString("hex")}-${safeName}`;

  const supabase = getSupabaseServer();
  const { error: upErr } = await supabase.storage
    .from(bucket)
    .upload(objectPath, bytes, { contentType: mime, upsert: false });

  if (upErr) {
    throw new ListingsUnavailableError(
      `Storage upload failed (${bucket}): ${upErr.message || "unknown error"}`,
      503
    );
  }

  let url;
  if (bucket === "vendor-media") {
    const { data: pubData } = supabase.storage.from(bucket).getPublicUrl(objectPath);
    url = pubData?.publicUrl || "";
  } else {
    url = `/api/admin/vendor-media?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(
      objectPath
    )}`;
  }

  return {
    name: safeName,
    path: objectPath,
    url,
    bucket,
    size: file.size,
    mimeType: mime,
  };
}
