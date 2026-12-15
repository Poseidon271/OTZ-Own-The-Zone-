import { NextResponse } from "next/server";
import { getSupabaseServer, isServerSupabaseConfigured } from "@/lib/supabaseServer";
import { enforceCsrf, getSessionUser, isAccountRestricted } from "@/lib/serverAuth";
import { isValidUuid } from "@/lib/env";
import { enforceRateLimit } from "@/lib/rateLimit";
import { getStaticCatalogListing } from "@/lib/staticCatalogLookup";
import {
  getListingForCartValidation,
  ListingsUnavailableError,
} from "@/lib/listingsRepository";

const MAX_BULK_ITEMS = 50;
const MAX_CART_ITEMS = 200;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_IDENTIFIER_LEN = 160;
const MAX_SPECS_LEN = 300;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;
const CONTROL_CHAR_GLOBAL_REGEX = /[\u0000-\u001F\u007F]/g;

function cleanText(val, maxLen = 240) {
  if (val === null || val === undefined) return "";
  if (typeof val !== "string" && typeof val !== "number" && typeof val !== "boolean") {
    return "";
  }
  return String(val).replace(CONTROL_CHAR_GLOBAL_REGEX, "").trim().slice(0, maxLen);
}

function validateListingIdentifier(rawId, { required = false } = {}) {
  if (rawId === undefined || rawId === null) {
    return required
      ? { error: "listing_id is required and must be a non-empty string." }
      : { value: null };
  }
  if (typeof rawId !== "string" && typeof rawId !== "number") {
    return { error: "listing_id must be a string." };
  }
  const str = String(rawId);
  if (CONTROL_CHAR_REGEX.test(str)) {
    return { error: "listing_id contains invalid control characters." };
  }
  const trimmed = str.trim();
  if (!trimmed) {
    return required
      ? { error: "listing_id is required and must be a non-empty string." }
      : { value: null };
  }
  if (trimmed.length > MAX_IDENTIFIER_LEN) {
    return { error: `listing_id exceeds maximum length of ${MAX_IDENTIFIER_LEN} characters.` };
  }
  return { value: trimmed };
}

function validateSpecs(rawSpecs) {
  if (rawSpecs === undefined || rawSpecs === null) {
    return { value: "", provided: false };
  }
  if (typeof rawSpecs !== "string") {
    return { error: "specs must be a string." };
  }
  if (CONTROL_CHAR_REGEX.test(rawSpecs)) {
    return { error: "specs contains invalid control characters." };
  }
  const trimmed = rawSpecs.trim();
  if (trimmed.length > MAX_SPECS_LEN) {
    return { error: `specs exceeds maximum length of ${MAX_SPECS_LEN} characters.` };
  }
  return { value: trimmed, provided: true };
}

function sanitizeImageUrl(raw) {
  const cleaned = cleanText(raw, 500);
  if (!cleaned) return "";
  if (cleaned.startsWith("/") && !cleaned.startsWith("//")) {
    return cleaned;
  }
  try {
    const parsed = new URL(cleaned);
    if (
      parsed.protocol === "https:" ||
      (parsed.protocol === "http:" &&
        (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost"))
    ) {
      return cleaned;
    }
  } catch {
    return "";
  }
  return "";
}

function parsePositiveInt(val, fallback = null) {
  if (val === undefined || val === null || val === "") return fallback;
  const num = typeof val === "number" ? val : Number(String(val).trim());
  if (!Number.isInteger(num) || num < 1 || num > 3650) {
    return NaN;
  }
  return num;
}

function sanitizeListingSnapshot(raw, { listing_id, specs, duration }) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const priceNum = Number(src.price ?? 0);
  const dailyRateNum = Number(src.dailyRate ?? priceNum ?? 0);
  const safePrice = Number.isFinite(priceNum) && priceNum >= 0 && priceNum <= 1000000000 ? priceNum : 0;
  const safeDailyRate =
    Number.isFinite(dailyRateNum) && dailyRateNum >= 0 && dailyRateNum <= 1000000000
      ? dailyRateNum
      : safePrice;

  const languages = Array.isArray(src.languages)
    ? src.languages
        .map((l) => cleanText(l, 40))
        .filter(Boolean)
        .slice(0, 20)
    : [];

  const rawRateStatus = cleanText(src.rateCardStatus || "", 40).toLowerCase();
  const allowedRateStatuses = new Set(["available", "on_request", "pending_review", "expired", "unconfirmed"]);
  const rateCardStatus = allowedRateStatuses.has(rawRateStatus)
    ? rawRateStatus
    : safePrice > 0
    ? "available"
    : "on_request";
  const rateConfirmed =
    typeof src.rateConfirmed === "boolean"
      ? src.rateConfirmed
      : rateCardStatus === "available" && safePrice > 0;

  return {
    id: listing_id,
    title: cleanText(src.title || src.name || listing_id, 200) || listing_id,
    name: cleanText(src.name || src.title || listing_id, 200) || listing_id,
    price: safePrice,
    dailyRate: safeDailyRate,
    duration,
    reach: cleanText(src.reach || "Verified Reach", 120) || "Verified Reach",
    location:
      src.location && typeof src.location === "object" && !Array.isArray(src.location)
        ? cleanText(
            `${cleanText(src.location.city || "National", 80)}${
              src.location.region ? ` • ${cleanText(src.location.region, 60)}` : ""
            }`,
            160
          ) || "National"
        : cleanText(src.location || "National", 160) || "National",
    image: sanitizeImageUrl(src.image || src.coverImage || src.logo),
    logo: sanitizeImageUrl(src.logo || src.coverImage || src.image),
    category: cleanText(src.category || "General Interest", 80) || "General Interest",
    subCategory: cleanText(src.subCategory || "", 80),
    mediaType: cleanText(src.mediaType || "", 80),
    channelDomain: cleanText(src.channelDomain || "Media", 80) || "Media",
    specs: typeof specs === "string" ? specs : "",
    frequency: cleanText(src.frequency || "Regular Edition", 80) || "Regular Edition",
    languages,
    rateCardStatus,
    rateConfirmed,
  };
}

function mapCartRowToClientItem(row) {
  const canonicalSpecs = typeof row.specs === "string" ? row.specs : "";
  const snap = sanitizeListingSnapshot(row.listing_data, {
    listing_id: row.listing_id,
    specs: canonicalSpecs,
    duration: row.duration || 1,
  });

  return {
    ...snap,
    cart_item_id: row.id,
    id: row.listing_id,
    specs: canonicalSpecs,
    display_specs: canonicalSpecs || "Standard Placement",
    duration: Number(row.duration) || 1,
    updated_at: row.updated_at,
  };
}

function validateAndNormalizeIncomingItem(rawItem) {
  if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
    return { error: "Each cart item must be a valid object." };
  }

  const rawId = rawItem.listing_id ?? rawItem.id;
  const idCheck = validateListingIdentifier(rawId, { required: true });
  if (idCheck.error) {
    return { error: idCheck.error };
  }
  const listing_id = idCheck.value;

  const rawSpecs = rawItem.specs ?? rawItem.listing_data?.specs;
  const specsCheck = validateSpecs(rawSpecs);
  if (specsCheck.error) {
    return { error: specsCheck.error };
  }
  const specs = specsCheck.value;

  const duration = parsePositiveInt(rawItem.duration ?? rawItem.listing_data?.duration, 1);
  if (!Number.isInteger(duration) || duration < 1) {
    return { error: "duration must be a positive integer." };
  }

  if (
    rawItem.listing_data !== undefined &&
    rawItem.listing_data !== null &&
    (typeof rawItem.listing_data !== "object" || Array.isArray(rawItem.listing_data))
  ) {
    return { error: "listing_data must be a valid object." };
  }

  const rawSnapshot =
    rawItem.listing_data && typeof rawItem.listing_data === "object"
      ? rawItem.listing_data
      : rawItem;

  const listing_data = sanitizeListingSnapshot(rawSnapshot, {
    listing_id,
    specs,
    duration,
  });

  return {
    item: {
      listing_id,
      specs,
      duration,
      listing_data,
    },
  };
}

async function authorizeCartRequest(request, { requireMutationChecks = false } = {}) {
  if (requireMutationChecks) {
    const csrfError = enforceCsrf(request);
    if (csrfError) return { errorResponse: csrfError };

    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "cart",
      limit: 120,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return { errorResponse: rateLimitError };
  }

  const user = await getSessionUser(request);
  if (!user) {
    return { errorResponse: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  if (isAccountRestricted(user, user.profile)) {
    return {
      errorResponse: NextResponse.json(
        { error: "Account is inactive or restricted." },
        { status: 403 }
      ),
    };
  }

  if (!isServerSupabaseConfigured()) {
    return {
      errorResponse: NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      ),
    };
  }

  return { user };
}

async function fetchUserCartItems(supabase, userId) {
  const { data, error } = await supabase
    .from("cart_items")
    .select("id, user_id, listing_id, specs, duration, listing_data, created_at, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(MAX_CART_ITEMS);

  if (error) {
    throw error;
  }

  return (data || []).map(mapCartRowToClientItem);
}

async function readBoundedStreamText(request) {
  if (!request.body || typeof request.body.getReader !== "function") {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
      return { tooLarge: true };
    }
    return { text };
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunkLen = value ? value.byteLength : 0;
      totalBytes += chunkLen;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      if (value && chunkLen > 0) {
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder("utf-8").decode(combined) };
}

async function parseBoundedJson(request) {
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const contentLength = Number(rawContentLength.trim());
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return {
        errorResponse: NextResponse.json({ error: "Request payload too large." }, { status: 413 }),
      };
    }
  }

  let rawText = "";
  try {
    const streamRes = await readBoundedStreamText(request);
    if (streamRes.tooLarge) {
      return {
        errorResponse: NextResponse.json({ error: "Request payload too large." }, { status: 413 }),
      };
    }
    rawText = streamRes.text;
  } catch {
    return { errorResponse: NextResponse.json({ error: "Unable to read request body." }, { status: 400 }) };
  }

  if (!rawText.trim()) {
    return { body: {} };
  }

  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { errorResponse: NextResponse.json({ error: "JSON body must be an object." }, { status: 400 }) };
    }
    return { body: parsed };
  } catch {
    return { errorResponse: NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 }) };
  }
}

export async function GET(request) {
  try {
    const auth = await authorizeCartRequest(request);
    if (auth.errorResponse) return auth.errorResponse;
    const { user } = auth;

    if (!isValidUuid(user.id)) {
      return NextResponse.json({ success: true, items: [] });
    }

    const supabase = getSupabaseServer();
    const items = await fetchUserCartItems(supabase, user.id);
    return NextResponse.json({ success: true, items });
  } catch (error) {
    console.error("GET /api/cart error:", error?.message || error);
    return NextResponse.json({ error: "Failed to retrieve cart items." }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const auth = await authorizeCartRequest(request, { requireMutationChecks: true });
    if (auth.errorResponse) return auth.errorResponse;
    const { user } = auth;

    if (!isValidUuid(user.id)) {
      return NextResponse.json(
        { error: "Persistent cart requires a Supabase-authenticated user account." },
        { status: 400 }
      );
    }

    const parsed = await parseBoundedJson(request);
    if (parsed.errorResponse) return parsed.errorResponse;
    const { body } = parsed;

    const rawList = Array.isArray(body.items)
      ? body.items
      : body.item
      ? [body.item]
      : [body];

    if (rawList.length === 0) {
      return NextResponse.json({ error: "At least one cart item is required." }, { status: 400 });
    }
    if (rawList.length > MAX_BULK_ITEMS) {
      return NextResponse.json(
        { error: `Cannot add more than ${MAX_BULK_ITEMS} items in a single request.` },
        { status: 400 }
      );
    }

    const dedupedMap = new Map();
    for (const rawItem of rawList) {
      const normalized = validateAndNormalizeIncomingItem(rawItem);
      if (normalized.error) {
        return NextResponse.json({ error: normalized.error }, { status: 400 });
      }
      const key = `${normalized.item.listing_id}\u0000${normalized.item.specs}`;
      if (dedupedMap.has(key)) {
        const existing = dedupedMap.get(key);
        if (
          existing.duration !== normalized.item.duration ||
          existing.listing_data.price !== normalized.item.listing_data.price ||
          existing.listing_data.title !== normalized.item.listing_data.title
        ) {
          return NextResponse.json(
            {
              error:
                "Conflicting duplicate items for the same listing_id and specs in a single request.",
            },
            { status: 400 }
          );
        }
      } else {
        dedupedMap.set(key, normalized.item);
      }
    }

    const uniqueListingIds = Array.from(
      new Set(Array.from(dedupedMap.values()).map((item) => item.listing_id))
    );
    const dbRecordsById = new Map();
    for (const listingId of uniqueListingIds) {
      const staticEntry = getStaticCatalogListing(listingId);
      if (staticEntry) {
        continue;
      }
      const dbListing = await getListingForCartValidation(listingId);
      if (!dbListing) {
        return NextResponse.json(
          { error: `Referenced listing was not found: ${listingId}` },
          { status: 404 }
        );
      }
      if (dbListing.state === "deleted" || dbListing.state === "archived") {
        return NextResponse.json(
          { error: `Referenced listing is not available for cart: ${listingId}` },
          { status: 400 }
        );
      }
      dbRecordsById.set(listingId, dbListing);
    }

    for (const item of dedupedMap.values()) {
      const staticTruth = getStaticCatalogListing(item.listing_id, item.specs);
      if (staticTruth) {
        item.listing_data = {
          ...item.listing_data,
          title: item.listing_data.title || staticTruth.title,
          price: staticTruth.price,
          dailyRate: staticTruth.price,
          rateCardStatus: staticTruth.rateCardStatus,
          rateConfirmed: staticTruth.rateConfirmed,
        };
        continue;
      }

      const dbRecord = dbRecordsById.get(item.listing_id);
      if (dbRecord) {
        const dbState = String(dbRecord.state || "submitted").toLowerCase();
        const metaStatus = String(dbRecord.metadata_rate_status || "").toLowerCase();
        let authoritativeStatus = "on_request";
        let authoritativePrice = 0;
        let authoritativeConfirmed = false;

        if (dbState !== "published") {
          authoritativeStatus =
            dbState === "expired"
              ? "expired"
              : dbState === "on_request"
              ? "on_request"
              : "pending_review";
        } else if (
          metaStatus === "expired" ||
          metaStatus === "pending_review" ||
          metaStatus === "on_request"
        ) {
          authoritativeStatus = metaStatus;
        } else {
          const cleanSpecs = String(item.specs || "").trim().toLowerCase();
          const packages = Array.isArray(dbRecord.pricing_packages)
            ? dbRecord.pricing_packages
            : [];
          const matchedPkg = cleanSpecs
            ? packages.find(
                (p) => String(p?.option || "").trim().toLowerCase() === cleanSpecs
              )
            : null;
          const rawPrice = Number(matchedPkg?.price ?? dbRecord.raw_price ?? 0);
          if (Number.isFinite(rawPrice) && rawPrice > 0) {
            authoritativePrice = rawPrice;
            authoritativeStatus = "available";
            authoritativeConfirmed = true;
          } else {
            authoritativeStatus = "on_request";
          }
        }

        const safeTitle = cleanText(dbRecord.title || item.listing_id, 200) || item.listing_id;
        item.listing_data = {
          ...item.listing_data,
          title: safeTitle,
          name: safeTitle,
          price: authoritativePrice,
          dailyRate: authoritativePrice,
          rateCardStatus: authoritativeStatus,
          rateConfirmed: authoritativeConfirmed,
        };
      }
    }

    const supabase = getSupabaseServer();
    const { data: existingRows, error: existingErr } = await supabase
      .from("cart_items")
      .select("listing_id, specs")
      .eq("user_id", user.id);

    if (existingErr) {
      console.error("POST /api/cart existing lookup error:", existingErr.message || existingErr);
      return NextResponse.json({ error: "Failed to save cart items." }, { status: 500 });
    }

    const existingKeys = new Set(
      (existingRows || []).map((r) => `${r.listing_id}\u0000${r.specs || ""}`)
    );

    const rowsToInsert = [];
    for (const [key, item] of dedupedMap.entries()) {
      // Preserve existing server-side selections on conflict/merge and keep POST idempotent
      if (!existingKeys.has(key)) {
        rowsToInsert.push({
          user_id: user.id,
          listing_id: item.listing_id,
          specs: item.specs,
          duration: item.duration,
          listing_data: item.listing_data,
        });
      }
    }

    // Application-level capacity check (non-atomic across concurrent requests from separate tabs/sessions)
    if (existingKeys.size + rowsToInsert.length > MAX_CART_ITEMS) {
      return NextResponse.json(
        { error: `Cart cannot exceed ${MAX_CART_ITEMS} items.` },
        { status: 400 }
      );
    }

    let actualAddedCount = 0;
    if (rowsToInsert.length > 0) {
      const { data: insertedRows, error: upsertErr } = await supabase
        .from("cart_items")
        .upsert(rowsToInsert, {
          onConflict: "user_id,listing_id,specs",
          ignoreDuplicates: true,
        })
        .select("id");

      if (upsertErr) {
        console.error("POST /api/cart upsert error:", upsertErr.message || upsertErr);
        return NextResponse.json({ error: "Failed to save cart items." }, { status: 500 });
      }
      actualAddedCount = Array.isArray(insertedRows) ? insertedRows.length : 0;
    }

    const items = await fetchUserCartItems(supabase, user.id);
    return NextResponse.json({
      success: true,
      addedCount: actualAddedCount,
      items,
    });
  } catch (error) {
    if (error instanceof ListingsUnavailableError || error?.status === 503) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error("POST /api/cart error:", error?.message || error);
    return NextResponse.json({ error: "Failed to save cart items." }, { status: 500 });
  }
}

export async function PATCH(request) {
  try {
    const auth = await authorizeCartRequest(request, { requireMutationChecks: true });
    if (auth.errorResponse) return auth.errorResponse;
    const { user } = auth;

    if (!isValidUuid(user.id)) {
      return NextResponse.json(
        { error: "Persistent cart requires a Supabase-authenticated user account." },
        { status: 400 }
      );
    }

    const parsed = await parseBoundedJson(request);
    if (parsed.errorResponse) return parsed.errorResponse;
    const { body } = parsed;

    const duration = parsePositiveInt(body.duration);
    if (!Number.isInteger(duration) || duration < 1) {
      return NextResponse.json(
        { error: "duration must be a positive integer." },
        { status: 400 }
      );
    }

    if (body.id !== undefined && body.id !== null && (typeof body.id !== "string" || !isValidUuid(body.id.trim()))) {
      return NextResponse.json({ error: "id must be a valid UUID." }, { status: 400 });
    }
    const idCheck = validateListingIdentifier(body.listing_id, { required: false });
    if (idCheck.error) {
      return NextResponse.json({ error: idCheck.error }, { status: 400 });
    }
    const specsCheck = validateSpecs(body.specs);
    if (specsCheck.error) {
      return NextResponse.json({ error: specsCheck.error }, { status: 400 });
    }

    const cartRowId = typeof body.id === "string" && isValidUuid(body.id.trim()) ? body.id.trim() : null;
    const listingId = idCheck.value;
    const hasSpecs = specsCheck.provided;
    const specs = specsCheck.value;

    if (!cartRowId && !listingId) {
      return NextResponse.json(
        { error: "A valid cart item id or listing_id is required." },
        { status: 400 }
      );
    }

    if (!cartRowId && !hasSpecs) {
      return NextResponse.json(
        { error: "specs is required when updating by listing_id." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseServer();
    let query = supabase
      .from("cart_items")
      .select("id, user_id, listing_id, specs, duration, listing_data")
      .eq("user_id", user.id);

    if (cartRowId) {
      query = query.eq("id", cartRowId);
    } else {
      query = query.eq("listing_id", listingId).eq("specs", specs);
    }

    const { data: matchedRows, error: findErr } = await query;
    if (findErr) {
      console.error("PATCH /api/cart lookup error:", findErr.message || findErr);
      return NextResponse.json({ error: "Failed to update cart item." }, { status: 500 });
    }

    if (!matchedRows || matchedRows.length === 0) {
      return NextResponse.json({ error: "Cart item not found." }, { status: 404 });
    }

    if (matchedRows.length !== 1) {
      return NextResponse.json(
        { error: "Ambiguous cart item match; provide a unique cart item id or (listing_id, specs)." },
        { status: 400 }
      );
    }

    const targetRow = matchedRows[0];
    const nextSnapshot = sanitizeListingSnapshot(
      { ...(targetRow.listing_data || {}), duration },
      { listing_id: targetRow.listing_id, specs: targetRow.specs, duration }
    );
    const { data: updatedRows, error: updErr } = await supabase
      .from("cart_items")
      .update({
        duration,
        listing_data: nextSnapshot,
      })
      .eq("id", targetRow.id)
      .eq("user_id", user.id)
      .select("id");

    if (updErr) {
      console.error("PATCH /api/cart update error:", updErr.message || updErr);
      return NextResponse.json({ error: "Failed to update cart item." }, { status: 500 });
    }

    if (!updatedRows || updatedRows.length === 0) {
      return NextResponse.json(
        { error: "Cart item was not found or was already removed." },
        { status: 404 }
      );
    }

    const items = await fetchUserCartItems(supabase, user.id);
    return NextResponse.json({ success: true, items });
  } catch (error) {
    console.error("PATCH /api/cart error:", error?.message || error);
    return NextResponse.json({ error: "Failed to update cart item." }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const auth = await authorizeCartRequest(request, { requireMutationChecks: true });
    if (auth.errorResponse) return auth.errorResponse;
    const { user } = auth;

    if (!isValidUuid(user.id)) {
      return NextResponse.json(
        { error: "Persistent cart requires a Supabase-authenticated user account." },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(request.url);
    const clearAll =
      searchParams.get("clear") === "true" || searchParams.get("all") === "true";
    const cartRowId = searchParams.get("id");
    const hasListingIdParam = searchParams.has("listing_id");
    const rawListingId = searchParams.get("listing_id");
    const hasSpecsParam = searchParams.has("specs");
    const rawSpecsParam = searchParams.get("specs");
    const allVariants = searchParams.get("all_variants") === "true";

    const supabase = getSupabaseServer();

    if (clearAll) {
      const { error: clearErr } = await supabase
        .from("cart_items")
        .delete()
        .eq("user_id", user.id);

      if (clearErr) {
        console.error("DELETE /api/cart clear error:", clearErr.message || clearErr);
        return NextResponse.json({ error: "Failed to clear cart." }, { status: 500 });
      }

      return NextResponse.json({ success: true, items: [] });
    }

    if (cartRowId !== null) {
      if (!isValidUuid(cartRowId.trim())) {
        return NextResponse.json({ error: "id must be a valid UUID." }, { status: 400 });
      }
      const { error: delErr } = await supabase
        .from("cart_items")
        .delete()
        .eq("id", cartRowId.trim())
        .eq("user_id", user.id);

      if (delErr) {
        console.error("DELETE /api/cart by id error:", delErr.message || delErr);
        return NextResponse.json({ error: "Failed to remove cart item." }, { status: 500 });
      }
    } else if (hasListingIdParam) {
      const idCheck = validateListingIdentifier(rawListingId, { required: true });
      if (idCheck.error) {
        return NextResponse.json({ error: idCheck.error }, { status: 400 });
      }
      if (!hasSpecsParam && !allVariants) {
        return NextResponse.json(
          {
            error:
              "specs is required to delete a specific variant, or pass all_variants=true to delete all variants for this listing.",
          },
          { status: 400 }
        );
      }

      let delQuery = supabase
        .from("cart_items")
        .delete()
        .eq("user_id", user.id)
        .eq("listing_id", idCheck.value);

      if (hasSpecsParam) {
        const specsCheck = validateSpecs(rawSpecsParam);
        if (specsCheck.error) {
          return NextResponse.json({ error: specsCheck.error }, { status: 400 });
        }
        delQuery = delQuery.eq("specs", specsCheck.value);
      }

      const { error: delErr } = await delQuery;
      if (delErr) {
        console.error("DELETE /api/cart by listing_id error:", delErr.message || delErr);
        return NextResponse.json({ error: "Failed to remove cart item." }, { status: 500 });
      }
    } else {
      return NextResponse.json(
        { error: "Provide id, listing_id, or clear=true." },
        { status: 400 }
      );
    }

    const items = await fetchUserCartItems(supabase, user.id);
    return NextResponse.json({ success: true, items });
  } catch (error) {
    console.error("DELETE /api/cart error:", error?.message || error);
    return NextResponse.json({ error: "Failed to remove cart item." }, { status: 500 });
  }
}
