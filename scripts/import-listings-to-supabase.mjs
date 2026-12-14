import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { createClient } from "@supabase/supabase-js";

const DEFAULT_SOURCE_PATH = path.join(process.cwd(), "src", "data", "db", "listings.json");
const LOCAL_ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const ALLOWED_STATES = new Set(["submitted", "published", "rejected", "archived"]);
const BATCH_SIZE = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KNOWN_KEYS = new Set([
  "id",
  "group_id",
  "owner_account_id",
  "owner_user_id",
  "owner_company",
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
  "metadata",
  "created_at",
  "updated_at",
]);

export const VERIFY_COLUMNS = [
  "id",
  "group_id",
  "owner_account_id",
  "owner_user_id",
  "owner_company",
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
  "metadata",
  "created_at",
  "updated_at",
];

/**
 * Explicit verified mapping only: legacy owner_account_id -> auth.users.id UUID.
 * Never infer owner_user_id merely because an account ID resembles a UUID.
 */
const VERIFIED_AUTH_USER_MAP = new Map();

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function deepEqualJson(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqualJson(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === "object") {
    const keysA = Object.keys(a).sort();
    const keysB = Object.keys(b).sort();
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i++) {
      const k = keysA[i];
      if (k !== keysB[i] || !deepEqualJson(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

/**
 * Enforces a strict local-only Supabase URL guard.
 * Allows only http/https targeting localhost, 127.0.0.1, or ::1.
 */
export function assertLocalSupabaseUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error(
      "Missing explicit local Supabase URL. Set LOCAL_SUPABASE_URL (e.g. http://127.0.0.1:54321) or pass --url=..."
    );
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid LOCAL_SUPABASE_URL format.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Unsupported URL protocol "${parsed.protocol}". Use http:// or https:// for local Supabase.`
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error("Embedded credentials in LOCAL_SUPABASE_URL are not permitted.");
  }

  const normalizedHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!LOCAL_ALLOWED_HOSTS.has(normalizedHost)) {
    throw new Error(
      `Refusing non-local Supabase host "${normalizedHost}". Only localhost, 127.0.0.1, and ::1 are allowed.`
    );
  }

  return parsed.origin;
}

function parseCliArgs(argv = []) {
  const args = { url: "", source: DEFAULT_SOURCE_PATH };
  for (const token of argv) {
    if (token.startsWith("--url=")) {
      args.url = token.slice("--url=".length);
    } else if (token.startsWith("--source=")) {
      args.source = path.resolve(token.slice("--source=".length));
    }
  }
  return args;
}

function parseOptionalTimestamp(value, fieldName, idLabel, errors) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== "string" || !value.trim()) {
    errors.push(
      `Listing "${idLabel}": "${fieldName}" must be a non-empty ISO timestamp string when provided.`
    );
    return undefined;
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    errors.push(`Listing "${idLabel}": invalid timestamp for "${fieldName}": ${value}`);
    return undefined;
  }
  return new Date(ms).toISOString();
}

function resolveNotNullString(item, fieldName, defaultVal, { requireNonBlank = false } = {}, idLabel, errors) {
  const value = item[fieldName];
  if (value === undefined) {
    if (requireNonBlank && !defaultVal.trim()) {
      errors.push(`Listing "${idLabel}": missing required NOT NULL field "${fieldName}".`);
    }
    return defaultVal;
  }
  if (typeof value !== "string") {
    errors.push(
      `Listing "${idLabel}": "${fieldName}" must be a string (received ${
        value === null ? "null" : Array.isArray(value) ? "array" : typeof value
      }).`
    );
    return defaultVal;
  }
  const trimmed = value.trim();
  if (requireNonBlank && !trimmed) {
    errors.push(`Listing "${idLabel}": required field "${fieldName}" cannot be empty.`);
  }
  return requireNonBlank ? trimmed : value;
}

function resolveNullableString(item, fieldName, idLabel, errors) {
  const value = item[fieldName];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    errors.push(
      `Listing "${idLabel}": optional field "${fieldName}" must be a string or null (received ${
        Array.isArray(value) ? "array" : typeof value
      }).`
    );
    return null;
  }
  return value;
}

function resolveStringArray(item, fieldName, defaultArr, idLabel, errors) {
  const value = item[fieldName];
  if (value === undefined) return [...defaultArr];
  if (!Array.isArray(value)) {
    errors.push(
      `Listing "${idLabel}": "${fieldName}" must be an array (received ${
        value === null ? "null" : typeof value
      }).`
    );
    return [...defaultArr];
  }
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== "string" || !value[i].trim()) {
      errors.push(`Listing "${idLabel}": "${fieldName}[${i}]" must be a non-empty string.`);
    }
  }
  return [...value];
}

/**
 * Validates and transforms all source records upfront against every column and
 * constraint of public.listings before making any database request.
 */
export function validateAndTransformListings(rawRecords) {
  if (!Array.isArray(rawRecords)) {
    throw new Error("Source listings payload must be a JSON array.");
  }

  const seenIds = new Set();
  const validationErrors = [];
  const preparedEntries = [];
  const expectedIds = [];
  const expectedRows = [];

  rawRecords.forEach((item, index) => {
    if (!isPlainObject(item)) {
      validationErrors.push(`Row ${index}: record must be a plain object.`);
      return;
    }

    if (typeof item.id !== "string" || !item.id.trim()) {
      validationErrors.push(`Row ${index}: missing or invalid required NOT NULL field "id".`);
      return;
    }
    const id = item.id.trim();
    if (seenIds.has(id)) {
      validationErrors.push(`Row ${index}: duplicate listing id "${id}".`);
      return;
    }
    seenIds.add(id);
    expectedIds.push(id);

    // Required & defaulted NOT NULL text columns
    const ownerAccountId = resolveNotNullString(
      item,
      "owner_account_id",
      "acc-ops-1",
      { requireNonBlank: true },
      id,
      validationErrors
    );
    const mediaType = resolveNotNullString(
      item,
      "media_type",
      "",
      { requireNonBlank: true },
      id,
      validationErrors
    );
    const title = resolveNotNullString(
      item,
      "title",
      "",
      { requireNonBlank: true },
      id,
      validationErrors
    );
    const parentNetwork = resolveNotNullString(
      item,
      "parent_network",
      "",
      { requireNonBlank: false },
      id,
      validationErrors
    );
    const visibilityMetric = resolveNotNullString(
      item,
      "visibility_metric",
      "",
      { requireNonBlank: false },
      id,
      validationErrors
    );
    const reachSource = resolveNotNullString(
      item,
      "reach_source",
      "Platform Insights",
      { requireNonBlank: false },
      id,
      validationErrors
    );
    const priceBand = resolveNotNullString(
      item,
      "price_band",
      "",
      { requireNonBlank: false },
      id,
      validationErrors
    );

    // Optional nullable text columns
    const groupId = resolveNullableString(item, "group_id", id, validationErrors);
    const ownerCompany = resolveNullableString(item, "owner_company", id, validationErrors);
    const specs = resolveNullableString(item, "specs", id, validationErrors);
    const imageUrl = resolveNullableString(item, "image_url", id, validationErrors);
    const reachDate = resolveNullableString(item, "reach_date", id, validationErrors);
    const eventDate = resolveNullableString(item, "event_date", id, validationErrors);
    const rejectionReason = resolveNullableString(item, "rejection_reason", id, validationErrors);

    // Validate explicit owner_user_id if provided; otherwise fall back to VERIFIED_AUTH_USER_MAP
    // Never infer owner_user_id from owner_account_id.
    let explicitOwnerUserId = null;
    if (item.owner_user_id !== undefined && item.owner_user_id !== null) {
      if (typeof item.owner_user_id !== "string" || !UUID_RE.test(item.owner_user_id.trim())) {
        validationErrors.push(`Listing "${id}": "owner_user_id" must be a valid UUID or null.`);
      } else {
        explicitOwnerUserId = item.owner_user_id.trim();
      }
    }

    // Required NOT NULL JSONB arrays
    const geography = resolveStringArray(item, "geography", [], id, validationErrors);
    const nicheTags = resolveStringArray(item, "niche_tags", [], id, validationErrors);
    const language = resolveStringArray(item, "language", [], id, validationErrors);
    const formats = resolveStringArray(item, "formats", [], id, validationErrors);

    let sponsorshipTiers = [];
    if (item.sponsorship_tiers !== undefined) {
      if (!Array.isArray(item.sponsorship_tiers)) {
        validationErrors.push(
          `Listing "${id}": "sponsorship_tiers" must be an array (received ${
            item.sponsorship_tiers === null ? "null" : typeof item.sponsorship_tiers
          }).`
        );
      } else {
        sponsorshipTiers = [...item.sponsorship_tiers];
      }
    }

    // Numeric raw_price (nullable, non-negative, fits NUMERIC(12, 2))
    let rawPrice = null;
    if (item.raw_price !== undefined && item.raw_price !== null) {
      if (
        typeof item.raw_price !== "number" ||
        !Number.isFinite(item.raw_price) ||
        item.raw_price < 0 ||
        item.raw_price >= 1e10
      ) {
        validationErrors.push(
          `Listing "${id}": "raw_price" must be a finite non-negative number < 1e10.`
        );
      } else {
        rawPrice = item.raw_price;
      }
    }

    // Required NOT NULL state & booleans (no truthy/falsy coercion)
    let state = "submitted";
    if (item.state !== undefined) {
      if (typeof item.state !== "string" || !ALLOWED_STATES.has(item.state)) {
        validationErrors.push(
          `Listing "${id}": invalid "state" (${JSON.stringify(item.state)}).`
        );
      } else {
        state = item.state;
      }
    }

    let verified = false;
    if (item.verified !== undefined) {
      if (typeof item.verified !== "boolean") {
        validationErrors.push(
          `Listing "${id}": "verified" must be a boolean (received ${
            item.verified === null ? "null" : typeof item.verified
          }).`
        );
      } else {
        verified = item.verified;
      }
    }

    let isOtzOriginal = false;
    if (item.is_otz_original !== undefined) {
      if (typeof item.is_otz_original !== "boolean") {
        validationErrors.push(
          `Listing "${id}": "is_otz_original" must be a boolean (received ${
            item.is_otz_original === null ? "null" : typeof item.is_otz_original
          }).`
        );
      } else {
        isOtzOriginal = item.is_otz_original;
      }
    }

    // Reject unknown source keys and preserve explicitly supplied metadata as-is
    for (const k of Object.keys(item)) {
      if (!KNOWN_KEYS.has(k)) {
        validationErrors.push(`Listing "${id}": unknown source key "${k}".`);
      }
    }

    const baseMetadata = {};
    if (item.metadata !== undefined) {
      if (!isPlainObject(item.metadata)) {
        validationErrors.push(
          `Listing "${id}": "metadata" must be a plain object (received ${
            item.metadata === null
              ? "null"
              : Array.isArray(item.metadata)
              ? "array"
              : typeof item.metadata
          }).`
        );
      } else {
        Object.assign(baseMetadata, item.metadata);
      }
    }

    // Timestamps: explicit ISO string when provided, omitted so DB DEFAULT now() applies when absent
    const createdAt = parseOptionalTimestamp(item.created_at, "created_at", id, validationErrors);
    const updatedAt = parseOptionalTimestamp(item.updated_at, "updated_at", id, validationErrors);

    const row = {
      id,
      group_id: groupId,
      owner_account_id: ownerAccountId,
      owner_user_id: explicitOwnerUserId || VERIFIED_AUTH_USER_MAP.get(ownerAccountId) || null,
      owner_company: ownerCompany,
      media_type: mediaType,
      title,
      parent_network: parentNetwork,
      specs,
      image_url: imageUrl,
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
      event_date: eventDate,
      state,
      verified,
      is_otz_original: isOtzOriginal,
      rejection_reason: rejectionReason,
      metadata: baseMetadata,
    };

    if (createdAt !== undefined) row.created_at = createdAt;
    if (updatedAt !== undefined) row.updated_at = updatedAt;

    const bucketKey = `${createdAt !== undefined ? 1 : 0}${updatedAt !== undefined ? 1 : 0}`;
    preparedEntries.push({ bucketKey, row });
    expectedRows.push(row);
  });

  if (validationErrors.length > 0) {
    throw new Error(
      `Pre-import validation failed (${validationErrors.length} error(s)):\n` +
        validationErrors.join("\n")
    );
  }

  return { preparedEntries, expectedIds, expectedRows };
}

export function partitionBatches(preparedEntries, batchSize = BATCH_SIZE) {
  const buckets = new Map();
  for (const { bucketKey, row } of preparedEntries) {
    if (!buckets.has(bucketKey)) buckets.set(bucketKey, []);
    buckets.get(bucketKey).push(row);
  }

  const batches = [];
  for (const rows of buckets.values()) {
    for (let i = 0; i < rows.length; i += batchSize) {
      batches.push(rows.slice(i, i + batchSize));
    }
  }
  return batches;
}

const SCALAR_COMPARE_FIELDS = [
  "group_id",
  "owner_account_id",
  "owner_user_id",
  "owner_company",
  "media_type",
  "title",
  "parent_network",
  "specs",
  "image_url",
  "visibility_metric",
  "reach_source",
  "reach_date",
  "price_band",
  "event_date",
  "state",
  "verified",
  "is_otz_original",
  "rejection_reason",
];

const JSONB_COMPARE_FIELDS = [
  "geography",
  "niche_tags",
  "language",
  "formats",
  "sponsorship_tiers",
  "metadata",
];

/**
 * Compares stored database rows against transformed source payloads.
 * Reports missing IDs separately from field-level mismatches.
 */
export function compareImportedListings(expectedRows, storedRows) {
  const storedMap = new Map();
  for (const row of storedRows || []) {
    if (row && typeof row.id === "string") {
      storedMap.set(row.id, row);
    }
  }

  const missingIds = [];
  const mismatchedRecords = [];
  let matchedRowsCount = 0;

  for (const expected of expectedRows) {
    const actual = storedMap.get(expected.id);
    if (!actual) {
      missingIds.push(expected.id);
      continue;
    }

    const diffs = [];

    for (const field of SCALAR_COMPARE_FIELDS) {
      const expVal = expected[field] === undefined ? null : expected[field];
      const actVal = actual[field] === undefined ? null : actual[field];
      if (expVal !== actVal) {
        diffs.push({ field, expected: expVal, actual: actVal });
      }
    }

    // NUMERIC(12, 2) may serialize as number or numeric string
    if (expected.raw_price === null) {
      if (actual.raw_price !== null && actual.raw_price !== undefined) {
        diffs.push({ field: "raw_price", expected: null, actual: actual.raw_price });
      }
    } else {
      const actualNum =
        actual.raw_price === null || actual.raw_price === undefined
          ? NaN
          : Number(actual.raw_price);
      if (!Number.isFinite(actualNum) || actualNum !== expected.raw_price) {
        diffs.push({ field: "raw_price", expected: expected.raw_price, actual: actual.raw_price });
      }
    }

    for (const field of JSONB_COMPARE_FIELDS) {
      if (!deepEqualJson(expected[field], actual[field])) {
        diffs.push({ field, expected: expected[field], actual: actual[field] });
      }
    }

    // Verify NOT NULL timestamps exist and match explicit source timestamps if supplied
    for (const tsField of ["created_at", "updated_at"]) {
      const actMs = actual[tsField] ? Date.parse(actual[tsField]) : NaN;
      if (!Number.isFinite(actMs)) {
        diffs.push({
          field: tsField,
          expected: expected[tsField] || "non-null TIMESTAMPTZ",
          actual: actual[tsField] ?? null,
        });
      } else if (expected[tsField] !== undefined) {
        const expMs = Date.parse(expected[tsField]);
        if (actMs !== expMs) {
          diffs.push({ field: tsField, expected: expected[tsField], actual: actual[tsField] });
        }
      }
    }

    if (diffs.length > 0) {
      mismatchedRecords.push({ id: expected.id, diffs });
    } else {
      matchedRowsCount += 1;
    }
  }

  return {
    expectedCount: expectedRows.length,
    verifiedPresentCount: expectedRows.length - missingIds.length,
    matchedRowsCount,
    missingIds,
    mismatchedCount: mismatchedRecords.length,
    mismatchedRecords,
  };
}

export async function runLocalListingsImport({
  rawUrl,
  serviceRoleKey,
  sourcePath = DEFAULT_SOURCE_PATH,
  clientFactory = createClient,
} = {}) {
  const localOrigin = assertLocalSupabaseUrl(rawUrl);

  if (typeof serviceRoleKey !== "string" || !serviceRoleKey.trim()) {
    throw new Error(
      "Missing explicit local service-role key. Set LOCAL_SUPABASE_SERVICE_ROLE_KEY (never loaded from .env files)."
    );
  }

  const rawContent = fs.readFileSync(sourcePath, "utf8");
  const rawRecords = JSON.parse(rawContent);
  const { preparedEntries, expectedIds, expectedRows } = validateAndTransformListings(rawRecords);
  const batches = partitionBatches(preparedEntries, BATCH_SIZE);

  const supabase = clientFactory(localOrigin, serviceRoleKey.trim(), {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  // Pre-import table count check (never assume empty table)
  const { count: previousCount, error: preCountErr } = await supabase
    .from("listings")
    .select("id", { count: "exact", head: true });

  if (preCountErr || typeof previousCount !== "number") {
    throw new Error(
      `Pre-import table count check failed: ${preCountErr?.message || "missing count"}`
    );
  }

  const summary = {
    targetOrigin: localOrigin,
    sourceCount: rawRecords.length,
    batchSize: BATCH_SIZE,
    previousTableCount: previousCount,
    attempted: 0,
    inserted: 0,
    skipped: 0,
    failed: 0,
    abortedAfterFailedBatch: false,
    verifiedPresentCount: 0,
    matchedRowsCount: 0,
    missingIds: [],
    mismatchedCount: 0,
    mismatchedRecords: [],
    expectedTableCount: previousCount,
    totalTableCount: null,
    countReconciled: false,
  };

  // Insert batches with ON CONFLICT (id) DO NOTHING; stop immediately on batch failure
  for (let idx = 0; idx < batches.length; idx++) {
    const batch = batches[idx];
    summary.attempted += batch.length;

    const { data, error } = await supabase
      .from("listings")
      .upsert(batch, { onConflict: "id", ignoreDuplicates: true })
      .select("id");

    if (error) {
      summary.failed += batch.length;
      summary.abortedAfterFailedBatch = true;
      console.error(
        `Batch ${idx + 1}/${batches.length} failed (${batch.length} record(s)): ${error.message}`
      );
      break;
    }

    const insertedCount = Array.isArray(data) ? data.length : 0;
    summary.inserted += insertedCount;
    summary.skipped += batch.length - insertedCount;
  }

  summary.expectedTableCount = previousCount + summary.inserted;

  if (summary.failed > 0) {
    console.log("Listings import summary (ABORTED):", JSON.stringify(summary, null, 2));
    process.exitCode = 1;
    return summary;
  }

  // Post-import verification: fetch all expected IDs & full column set (including AD-0100)
  const storedRows = [];
  const selectColumns = VERIFY_COLUMNS.join(",");

  for (let i = 0; i < expectedIds.length; i += BATCH_SIZE) {
    const idSlice = expectedIds.slice(i, i + BATCH_SIZE);
    const { data: fetchedRows, error: verifyErr } = await supabase
      .from("listings")
      .select(selectColumns)
      .in("id", idSlice);

    if (verifyErr) {
      console.error(`Post-import verification query failed: ${verifyErr.message}`);
      process.exitCode = 1;
      return summary;
    }

    if (Array.isArray(fetchedRows)) {
      storedRows.push(...fetchedRows);
    }
  }

  const comparison = compareImportedListings(expectedRows, storedRows);
  summary.verifiedPresentCount = comparison.verifiedPresentCount;
  summary.matchedRowsCount = comparison.matchedRowsCount;
  summary.missingIds = comparison.missingIds;
  summary.mismatchedCount = comparison.mismatchedCount;
  summary.mismatchedRecords = comparison.mismatchedRecords;

  const { count: totalCount, error: countErr } = await supabase
    .from("listings")
    .select("id", { count: "exact", head: true });

  if (countErr || typeof totalCount !== "number") {
    console.error(`Post-import total count check failed: ${countErr?.message || "missing count"}`);
    process.exitCode = 1;
    return summary;
  }

  summary.totalTableCount = totalCount;
  summary.countReconciled = totalCount === summary.expectedTableCount;

  if (!summary.countReconciled) {
    console.error(
      `Count reconciliation failed: expected ${summary.expectedTableCount} (previous ${previousCount} + inserted ${summary.inserted}), observed ${totalCount}.`
    );
    process.exitCode = 1;
  }

  if (summary.missingIds.length > 0) {
    console.error(
      `Post-import verification failed: ${summary.missingIds.length} expected ID(s) missing.`
    );
    process.exitCode = 1;
  }
  if (summary.mismatchedCount > 0) {
    console.error(
      `Post-import verification noticed ${summary.mismatchedCount} record(s) whose stored values differ from source (existing records were not overwritten).`
    );
    process.exitCode = 1;
  }

  console.log("Listings import summary:", JSON.stringify(summary, null, 2));
  return summary;
}

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  const cli = parseCliArgs(process.argv.slice(2));
  // Strictly read explicit local-only env vars (never .env / .env.local / .env.production)
  const rawUrl = cli.url || process.env.LOCAL_SUPABASE_URL || "";
  const serviceRoleKey = process.env.LOCAL_SUPABASE_SERVICE_ROLE_KEY || "";

  runLocalListingsImport({
    rawUrl,
    serviceRoleKey,
    sourcePath: cli.source,
  }).catch((err) => {
    console.error("Local listings import error:", err?.message || err);
    process.exitCode = 1;
  });
}
