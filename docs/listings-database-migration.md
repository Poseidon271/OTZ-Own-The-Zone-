# OTZ Backend — Phase 2: Operational `public.listings` Migration Plan

> **Phase 2 Scope**: Migration DDL + supporting documentation only. No SQL has been executed against production, no records have been imported, and JSON fallback (`src/lib/db.js` / `src/data/db/listings.json`) remains intact until database import and application verification succeed.
>
> **Static Catalogs Excluded from Phase 2**: `src/data/marketplaceListings.js`, `src/data/newspapers.json`, and `src/data/magazines.json` remain static read-only catalogs for this phase.

---

## A. Migration File Location

- [`supabase/migrations/20261211154500_create_listings_table.sql`](../supabase/migrations/20261211154500_create_listings_table.sql)

---

## B. Schema Design: Columns, Constraints, Indexes, Triggers & RLS

### 1. Columns & Constraints (`public.listings`)

| Column | PostgreSQL Type | Nullable / Default | Constraint / Purpose |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | `CHECK (length(trim(id)) > 0)`. Preserves existing IDs (`AD-001`..`AD-100`, `lst-*`, `lis-*`) and maintains `TEXT` compatibility with `saved_listings.listing_id` and `enquiries.referenced_listing_id`. |
| `group_id` | `TEXT` | `NULL` | Groups related placements (e.g. `grp-print-0`, `grp-ooh-1`). |
| `owner_account_id` | `TEXT` | `NOT NULL DEFAULT 'acc-ops-1'` | Preserves legacy text owner account IDs (`acc-ops-1`, `acc-host-*`) and Supabase user account strings. |
| `owner_user_id` | `UUID` | `NULL REFERENCES auth.users(id) ON DELETE SET NULL` | Nullable FK to `auth.users(id)` for Supabase-authenticated hosts (`isValidUuid(user.id)` in `src/lib/serverAuth.js`). `NULL` for legacy `acc-ops-1` / FileDb seed rows. **No FK to `public.profiles`** (table is unconfirmed in live production). |
| `owner_company` | `TEXT` | `NULL` | Optional company/publisher display label used by `/admin` moderation cards (`owner_company`). |
| `media_type` | `TEXT` | `NOT NULL` | `CHECK (length(trim(media_type)) > 0)` (e.g. `Print`, `OOH`, `Digital`, `TV`, `Radio`, `Cinema`, `Influencer-Creator`, `Event or Venue`). |
| `title` | `TEXT` | `NOT NULL` | `CHECK (length(trim(title)) > 0)`. Listing display title. |
| `parent_network` | `TEXT` | `NOT NULL DEFAULT ''` | Parent media owner / network (e.g. `Times of India`, `Disney+ Hotstar`). |
| `specs` | `TEXT` | `NULL` | Optional technical/slot specifications submitted via `/api/listings/submit`. |
| `image_url` | `TEXT` | `NULL` | Cover image URL/path (e.g. `https://images.unsplash.com/...` or `/images/...`). |
| `geography` | `JSONB` | `NOT NULL DEFAULT '[]'::jsonb` | `CHECK (jsonb_typeof(geography) = 'array')`. City/region tags (`["Bengaluru"]`, `["National", "National Grid"]`). |
| `niche_tags` | `JSONB` | `NOT NULL DEFAULT '[]'::jsonb` | `CHECK (jsonb_typeof(niche_tags) = 'array')`. Industry verticals (`["FMCG", "Real Estate"]`). |
| `language` | `JSONB` | `NOT NULL DEFAULT '[]'::jsonb` | `CHECK (jsonb_typeof(language) = 'array')`. Language tags (`["English", "Hindi"]`). |
| `formats` | `JSONB` | `NOT NULL DEFAULT '[]'::jsonb` | `CHECK (jsonb_typeof(formats) = 'array')`. Ad slot/format options (`["Per Insertion", "15s Digital Slot"]`). |
| `visibility_metric` | `TEXT` | `NOT NULL DEFAULT ''` | Reach summary string (e.g. `1,200,000 readers`). |
| `reach_source` | `TEXT` | `NOT NULL DEFAULT 'Platform Insights'` | Audited reach source disclosure (e.g. `IRS Verified`, `BARC`). |
| `reach_date` | `TEXT` | `NULL` | Month-year display label (`"August 2026"` in all 100 `listings.json` items; `"June 2026"`/`"July 2026"`/`toLocaleDateString("en-US", { month: "long", year: "numeric" })` in `db.js`). **Intentionally retained as `TEXT`** for compatibility because existing values are non-ISO display strings without day-of-month. |
| `price_band` | `TEXT` | `NOT NULL DEFAULT ''` | Budget tier label (`₹2L - ₹10L`, `₹10L+`). |
| `raw_price` | `NUMERIC(12, 2)` | `NULL` | `CHECK (raw_price IS NULL OR raw_price >= 0)`. Numeric base/daily rate. |
| `sponsorship_tiers` | `JSONB` | `NOT NULL DEFAULT '[]'::jsonb` | `CHECK (jsonb_typeof(sponsorship_tiers) = 'array')`. Used by Event/Venue listings (`/listings/[id]`). |
| `event_date` | `TEXT` | `NULL` | Event date display label (`"Nov 2026"` in `db.js`, `"November 2026"` fallback in `ListingClientPage.js`). **Intentionally retained as `TEXT`** for compatibility (`listings.json` currently omits `event_date`). |
| `state` | `TEXT` | `NOT NULL DEFAULT 'submitted'` | `CHECK (state IN ('submitted', 'published', 'rejected', 'archived'))`. |
| `verified` | `BOOLEAN` | `NOT NULL DEFAULT false` | Verified badge flag set strictly by admins/ops. |
| `is_otz_original` | `BOOLEAN` | `NOT NULL DEFAULT false` | OTZ Original badge flag used on `/listings/[id]`. |
| `rejection_reason` | `TEXT` | `NULL` | Moderation rejection reason from `/api/admin` (`reject-listing`). |
| `metadata` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` | `CHECK (jsonb_typeof(metadata) = 'object')`. Preserves extra CSV/submission properties without dropping data. |
| `search_vector` | `TSVECTOR` | `GENERATED ALWAYS ... STORED` | Full-text indexable vector over `title`, `parent_network`, `media_type`, `specs`, `owner_company`. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Record creation timestamp. |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Auto-updated on `UPDATE` via `trg_listings_updated_at`. |

### 2. Indexes & Query Alignment

- `idx_listings_state_created_at (state, created_at DESC)`: Powers `GET /api/listings` (`state = 'published'`) and admin moderation listing order (`created_at DESC`).
- `idx_listings_media_type_state (media_type, state)`: Powers category filtering on published inventory.
- `idx_listings_owner_user_id (owner_user_id) WHERE owner_user_id IS NOT NULL`: Powers host dashboard own-listings lookup.
- `idx_listings_owner_account_id (owner_account_id)`: Supports legacy `owner_account_id` lookups during cutover.
- `idx_listings_verified_state (verified, state)`: Supports verified-only inventory filtering.
- `idx_listings_raw_price (raw_price) WHERE raw_price IS NOT NULL`: Supports price sorting and range filters.
- `idx_listings_*_gin` (`geography`, `niche_tags`, `language`, `formats` with `jsonb_path_ops`): Supports JSONB `@>` containment filtering without full-table scans.
- `idx_listings_search_vector` (`GIN (search_vector)`): Supports fast keyword search (`@@ plainto_tsquery('english', ...)`).

### 3. Triggers & RLS Policies (Trusted Roles Only)

- **`public.is_listings_admin()` (`SECURITY INVOKER`)**: Checks `COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') IN ('admin', 'ops')`. **Never reads `user_metadata.role`**.
- **`public.protect_listings_moderation_fields()` (`SECURITY INVOKER`)**: `BEFORE UPDATE` trigger blocking any non-admin/non-`service_role` caller from modifying `id`, `owner_account_id`, `owner_user_id`, `state`, `verified`, `is_otz_original`, or `rejection_reason` (`SQLSTATE 42501`).
  - **Why `SECURITY INVOKER` (never `SECURITY DEFINER`)**: Under Supabase PostgREST, every HTTP request executes `SET LOCAL ROLE <jwt.role>` (`anon`, `authenticated`, or `service_role`). If a trigger function were marked `SECURITY DEFINER` and owned by `postgres`, PostgreSQL would set `current_user = 'postgres'` inside the function regardless of the caller, allowing any ordinary `authenticated` host to satisfy `current_user IN ('postgres', ...)` and bypass moderation checks. With `SECURITY INVOKER`, `current_user` preserves PostgREST's active switched role (`'authenticated'`, `'anon'`, `'service_role'`, or `'postgres'` only for direct DB owner/SQL Editor sessions where JWT role is not `anon`/`authenticated`).
- **Permissive RLS Policy Combination (PostgreSQL `OR` Semantics)**:
  - PostgreSQL evaluates multiple **permissive** policies on the same command and role with logical **`OR`**:
    - **`SELECT`**: Passes if `state = 'published'` (`anon`/`authenticated`) **OR** `owner_user_id = auth.uid()` (`authenticated` owner) **OR** `public.is_listings_admin()` (`authenticated` admin/ops). Anon never sees unpublished rows; hosts see published rows plus their own non-published rows; admins see all rows.
    - **`INSERT`**: Ordinary `authenticated` users fail `public.is_listings_admin()` and have **no** `INSERT` RLS policy, so direct client `INSERT` calls are rejected by RLS and cannot bypass server-side validation. All host submissions must pass through `POST /api/listings/submit`, which uses the server-side `service_role` client (`getSupabaseServer()`, bypassing RLS). Admins pass `"Admins have full access to listings"`.
    - **`UPDATE`**: Ordinary `authenticated` users pass `"Owners can edit own submitted listings"` only when `OLD.owner_user_id = auth.uid() AND OLD.state = 'submitted'` (`USING`) and `NEW` keeps `owner_user_id = auth.uid()`, `state = 'submitted'`, `verified = false`, `is_otz_original = false`, `rejection_reason IS NULL` (`WITH CHECK`), reinforced by `trg_protect_listings_moderation_fields` blocking changes to `id` and `owner_account_id` as well.
    - **`DELETE`**: Only `"Admins have full access to listings"` permits `DELETE` (`FOR ALL`); ordinary hosts and `anon` have no `DELETE` policy and are denied.
  - **`service_role` Privilege**: Supabase `service_role` has `BYPASSRLS` and explicit `GRANT ALL ON public.listings TO service_role`, so trusted server routes (`/api/listings/submit`, `/api/admin`) can insert and moderate records cleanly.

### 4. Server-Side Host Insert Integrity & Admin Verification

- **Host Insert Integrity (`/api/listings/submit`)**: Because Next.js API routes use `getSupabaseServer()` (`service_role`, which bypasses RLS), the API handler **must** derive `owner_user_id` strictly from `getSessionUser(request)` (`isValidUuid(user.id) ? user.id : null` — reject non-UUID hosts on Supabase writes), set `owner_account_id = String(user.account_id || user.id)` from the server session (never trusting `body.owner_account_id` or `body.owner_user_id`), and hardcode `state: 'submitted'`, `verified: false`, `is_otz_original: false`, `rejection_reason: null`.
- **Read-Only Admin Claim Verification (Before Enabling Production Moderation)**:
  Run read-only inspection in Supabase SQL Editor without modifying any user records:
  ```sql
  SELECT id, email, raw_app_meta_data, email_confirmed_at
  FROM auth.users
  WHERE lower(email) = '<configured-admin-email>';
  ```
  Confirm `raw_app_meta_data ->> 'role'` is `'admin'` or `'ops'` and `email_confirmed_at IS NOT NULL` for any account expected to authenticate directly via Supabase RLS.

### 5. Migration Safety & Preflight Verification

`CREATE TABLE IF NOT EXISTS public.listings` is a no-op if a `public.listings` table already exists: it will **not** add missing columns, change column types, or reconcile constraints on an existing table. Before running this migration against any environment, execute this read-only preflight check:

```sql
-- Preflight check: verify public.listings does not already exist with a different schema
SELECT table_schema, table_name
FROM information_schema.tables
WHERE table_schema = 'public' AND table_name = 'listings';

SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'listings'
ORDER BY ordinal_position;

SELECT policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'listings';
```
If `public.listings` already exists, **stop** and author an explicit `ALTER TABLE` reconciliation migration rather than relying on `CREATE TABLE IF NOT EXISTS`.

---

## C. JSON-to-Postgres Field Mapping (`src/data/db/listings.json` & Code Fields)

| Source Field (`listings.json` / `db.js` / APIs) | Target Column | Mapping Rule |
|---|---|---|
| `id` | `id` | Direct copy (`TEXT`, e.g. `"AD-001"`). |
| `group_id` | `group_id` | Direct copy (`TEXT`, nullable). |
| `owner_account_id` | `owner_account_id` | Direct copy (`"acc-ops-1"` -> `"acc-ops-1"`). |
| *(derived from auth UUID)* | `owner_user_id` | `NULL` for `"acc-ops-1"` / non-UUID legacy IDs; UUID for Supabase Auth hosts (`isValidUuid(user.id)`). |
| `owner_company` *(admin UI expectation)* | `owner_company` | Direct copy if present, else `NULL` (or populated from host `user.company` on submit). |
| `media_type` | `media_type` | Direct copy (`"Print"`, `"OOH"`, etc.). |
| `title` | `title` | Direct copy. |
| `parent_network` | `parent_network` | Direct copy (`COALESCE(parent_network, '')`). |
| `geography` | `geography` | Ensure JSON array (`Array.isArray(v) ? v : [v]`). |
| `niche_tags` | `niche_tags` | Ensure JSON array (`Array.isArray(v) ? v : [v]`). |
| `language` | `language` | Ensure JSON array (`Array.isArray(v) ? v : ["English"]`). |
| `visibility_metric` | `visibility_metric` | Direct copy. |
| `reach_source` | `reach_source` | Direct copy (default `"Platform Insights"`). |
| `reach_date` | `reach_date` | Direct copy (nullable). |
| `price_band` | `price_band` | Direct copy. |
| `raw_price` | `raw_price` | Numeric (`Number(raw_price)` or `NULL`). |
| `formats` | `formats` | Ensure JSON array (`Array.isArray(v) ? v : [v]`). |
| `specs` (`api/listings/submit`) | `specs` | Direct copy (nullable). |
| `image_url` | `image_url` | Direct copy (nullable). |
| `sponsorship_tiers` (`db.js` events) | `sponsorship_tiers` | JSON array (`[]` default). |
| `event_date` (`db.js` events) | `event_date` | Direct copy (nullable). |
| `state` | `state` | Validated against `('submitted', 'published', 'rejected', 'archived')`. |
| `verified` | `verified` | Boolean (`Boolean(verified)`). |
| `is_otz_original` (`db.js` / `admin`) | `is_otz_original` | Boolean (`Boolean(is_otz_original)`). |
| `rejection_reason` (`api/admin`) | `rejection_reason` | Direct copy (nullable). |
| `created_at` / `updated_at` | `created_at` / `updated_at` | Preserved if present, else `now()`. |
| Any unrecognized extra keys | `metadata` | Stored as key/value pairs in `metadata JSONB` so zero attributes are dropped. |

---

## D. Idempotent Import Approach (100 Existing JSON Listings)

> Do **not** execute until schema migration is applied and verified.

### Option 1: Idempotent Node.js Script (Validates All Records Upfront, Uses `service_role`)

```js
// Usage (in future implementation phase after schema migration is applied):
// node scripts/import-listings-to-supabase.mjs
import fs from "fs";
import path from "path";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
}

const ALLOWED_STATES = new Set(["submitted", "published", "rejected", "archived"]);
const KNOWN_KEYS = new Set([
  "id", "group_id", "owner_account_id", "owner_user_id", "owner_company",
  "media_type", "title", "parent_network", "specs", "image_url",
  "geography", "niche_tags", "language", "formats",
  "visibility_metric", "reach_source", "reach_date",
  "price_band", "raw_price", "sponsorship_tiers", "event_date",
  "state", "verified", "is_otz_original", "rejection_reason",
  "created_at", "updated_at",
]);

// Explicit verified mapping only (legacy account ID -> auth.users.id UUID).
// NEVER infer owner_user_id merely because owner_account_id looks like a UUID.
const VERIFIED_AUTH_USER_MAP = new Map();

const raw = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "src/data/db/listings.json"), "utf8")
);
if (!Array.isArray(raw)) {
  throw new Error("Expected src/data/db/listings.json to contain a JSON array.");
}

function parseOptionalTimestamp(val, fieldName, idLabel) {
  if (val === undefined || val === null || val === "") return undefined;
  const ms = Date.parse(val);
  if (!Number.isFinite(ms)) {
    throw new Error(`Invalid timestamp for ${fieldName} on listing "${idLabel}": ${val}`);
  }
  return new Date(ms).toISOString();
}

// 1. Validate ALL source records before sending any database writes
const seenIds = new Set();
const validationErrors = [];
const preparedEntries = [];

raw.forEach((item, index) => {
  if (!item || typeof item !== "object") {
    validationErrors.push(`Row ${index}: record must be an object.`);
    return;
  }

  const id = typeof item.id === "string" ? item.id.trim() : "";
  if (!id) {
    validationErrors.push(`Row ${index}: missing or empty required field "id".`);
    return;
  }
  if (seenIds.has(id)) {
    validationErrors.push(`Row ${index}: duplicate listing id "${id}".`);
    return;
  }
  seenIds.add(id);

  if (typeof item.media_type !== "string" || !item.media_type.trim()) {
    validationErrors.push(`Listing "${id}": missing or empty "media_type".`);
  }
  if (typeof item.title !== "string" || !item.title.trim()) {
    validationErrors.push(`Listing "${id}": missing or empty "title".`);
  }

  for (const arrField of ["geography", "niche_tags", "language", "formats", "sponsorship_tiers"]) {
    if (item[arrField] !== undefined && !Array.isArray(item[arrField])) {
      validationErrors.push(`Listing "${id}": "${arrField}" must be an array when provided.`);
    }
  }

  const state = item.state || "published";
  if (!ALLOWED_STATES.has(state)) {
    validationErrors.push(`Listing "${id}": invalid state "${state}".`);
  }

  let rawPrice = null;
  if (item.raw_price !== undefined && item.raw_price !== null) {
    const parsedPrice = Number(item.raw_price);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      validationErrors.push(`Listing "${id}": invalid non-negative number for "raw_price".`);
    } else {
      rawPrice = parsedPrice;
    }
  }

  let createdAt;
  let updatedAt;
  try {
    createdAt = parseOptionalTimestamp(item.created_at, "created_at", id);
    updatedAt = parseOptionalTimestamp(item.updated_at, "updated_at", id);
  } catch (tsErr) {
    validationErrors.push(tsErr.message);
  }

  const extraMetadata = {};
  for (const [k, v] of Object.entries(item)) {
    if (!KNOWN_KEYS.has(k)) extraMetadata[k] = v;
  }

  const row = {
    id,
    group_id: item.group_id || null,
    owner_account_id: item.owner_account_id || "acc-ops-1",
    owner_user_id: VERIFIED_AUTH_USER_MAP.get(item.owner_account_id) || null,
    owner_company: item.owner_company || null,
    media_type: String(item.media_type || "").trim(),
    title: String(item.title || "").trim(),
    parent_network: item.parent_network || "",
    specs: item.specs || null,
    image_url: item.image_url || null,
    geography: item.geography || [],
    niche_tags: item.niche_tags || [],
    language: item.language || ["English"],
    formats: item.formats || [],
    visibility_metric: item.visibility_metric || "",
    reach_source: item.reach_source || "Platform Insights",
    reach_date: item.reach_date || null,
    price_band: item.price_band || "",
    raw_price: rawPrice,
    sponsorship_tiers: item.sponsorship_tiers || [],
    event_date: item.event_date || null,
    state,
    verified: Boolean(item.verified),
    is_otz_original: Boolean(item.is_otz_original),
    rejection_reason: item.rejection_reason || null,
    metadata: extraMetadata,
  };

  // Preserve timestamps when present; omit keys when absent so DB defaults apply
  if (createdAt !== undefined) row.created_at = createdAt;
  if (updatedAt !== undefined) row.updated_at = updatedAt;

  const bucketKey = `${createdAt !== undefined ? 1 : 0}${updatedAt !== undefined ? 1 : 0}`;
  preparedEntries.push({ bucketKey, row });
});

if (validationErrors.length > 0) {
  throw new Error(
    `Import aborted: ${validationErrors.length} validation error(s):\n` +
      validationErrors.join("\n")
  );
}

// Group into uniform-key batches so missing timestamps use PostgreSQL DEFAULT now()
const buckets = new Map();
for (const { bucketKey, row } of preparedEntries) {
  if (!buckets.has(bucketKey)) buckets.set(bucketKey, []);
  buckets.get(bucketKey).push(row);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const summary = { attempted: 0, inserted: 0, skippedExisting: 0, failed: 0 };
const BATCH_SIZE = 50;

for (const bucketRows of buckets.values()) {
  for (let i = 0; i < bucketRows.length; i += BATCH_SIZE) {
    const batch = bucketRows.slice(i, i + BATCH_SIZE);
    summary.attempted += batch.length;

    const { data, error } = await supabase
      .from("listings")
      .upsert(batch, { onConflict: "id", ignoreDuplicates: true })
      .select("id");

    if (error) {
      summary.failed += batch.length;
      console.error("Batch import error:", error.message || error);
    } else {
      const insertedCount = Array.isArray(data) ? data.length : 0;
      summary.inserted += insertedCount;
      summary.skippedExisting += batch.length - insertedCount;
    }
  }
}

console.log("Listings import summary:", summary);
if (summary.failed > 0) process.exitCode = 1;
```

### Option 2: Idempotent SQL Pattern (Full Fields + Validation Using `jsonb_to_recordset`)

```sql
-- Validates array/numeric fields, preserves IDs & optional timestamps, retains metadata,
-- keeps owner_user_id NULL for legacy records, and skips existing moderated IDs.
WITH source_rows AS (
  SELECT *
  FROM jsonb_to_recordset('<PASTE_LISTINGS_JSON_ARRAY>'::jsonb) AS r(
    id TEXT,
    group_id TEXT,
    owner_account_id TEXT,
    owner_company TEXT,
    media_type TEXT,
    title TEXT,
    parent_network TEXT,
    specs TEXT,
    image_url TEXT,
    geography JSONB,
    niche_tags JSONB,
    language JSONB,
    formats JSONB,
    visibility_metric TEXT,
    reach_source TEXT,
    reach_date TEXT,
    price_band TEXT,
    raw_price NUMERIC,
    sponsorship_tiers JSONB,
    event_date TEXT,
    state TEXT,
    verified BOOLEAN,
    is_otz_original BOOLEAN,
    rejection_reason TEXT,
    metadata JSONB,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
  )
)
INSERT INTO public.listings (
  id, group_id, owner_account_id, owner_user_id, owner_company,
  media_type, title, parent_network, specs, image_url,
  geography, niche_tags, language, formats,
  visibility_metric, reach_source, reach_date,
  price_band, raw_price, sponsorship_tiers, event_date,
  state, verified, is_otz_original, rejection_reason,
  metadata, created_at, updated_at
)
SELECT
  trim(r.id),
  r.group_id,
  COALESCE(NULLIF(trim(r.owner_account_id), ''), 'acc-ops-1'),
  NULL::uuid, -- explicit verified auth.users mapping only; NULL for legacy records
  r.owner_company,
  trim(r.media_type),
  trim(r.title),
  COALESCE(r.parent_network, ''),
  r.specs,
  r.image_url,
  CASE WHEN r.geography IS NULL THEN '[]'::jsonb
       WHEN jsonb_typeof(r.geography) = 'array' THEN r.geography END,
  CASE WHEN r.niche_tags IS NULL THEN '[]'::jsonb
       WHEN jsonb_typeof(r.niche_tags) = 'array' THEN r.niche_tags END,
  CASE WHEN r.language IS NULL THEN '["English"]'::jsonb
       WHEN jsonb_typeof(r.language) = 'array' THEN r.language END,
  CASE WHEN r.formats IS NULL THEN '[]'::jsonb
       WHEN jsonb_typeof(r.formats) = 'array' THEN r.formats END,
  COALESCE(r.visibility_metric, ''),
  COALESCE(NULLIF(r.reach_source, ''), 'Platform Insights'),
  r.reach_date,
  COALESCE(r.price_band, ''),
  CASE WHEN r.raw_price IS NULL OR r.raw_price >= 0 THEN r.raw_price END,
  CASE WHEN r.sponsorship_tiers IS NULL THEN '[]'::jsonb
       WHEN jsonb_typeof(r.sponsorship_tiers) = 'array' THEN r.sponsorship_tiers END,
  r.event_date,
  COALESCE(r.state, 'published'),
  COALESCE(r.verified, false),
  COALESCE(r.is_otz_original, false),
  r.rejection_reason,
  CASE WHEN r.metadata IS NULL THEN '{}'::jsonb
       WHEN jsonb_typeof(r.metadata) = 'object' THEN r.metadata END,
  COALESCE(r.created_at, now()),
  COALESCE(r.updated_at, now())
FROM source_rows r
WHERE length(trim(COALESCE(r.id, ''))) > 0
  AND length(trim(COALESCE(r.media_type, ''))) > 0
  AND length(trim(COALESCE(r.title, ''))) > 0
  AND (r.raw_price IS NULL OR r.raw_price >= 0)
  AND (r.geography IS NULL OR jsonb_typeof(r.geography) = 'array')
  AND (r.niche_tags IS NULL OR jsonb_typeof(r.niche_tags) = 'array')
  AND (r.language IS NULL OR jsonb_typeof(r.language) = 'array')
  AND (r.formats IS NULL OR jsonb_typeof(r.formats) = 'array')
  AND (r.sponsorship_tiers IS NULL OR jsonb_typeof(r.sponsorship_tiers) = 'array')
  AND (r.metadata IS NULL OR jsonb_typeof(r.metadata) = 'object')
ON CONFLICT (id) DO NOTHING;
```

*(Note: table `CHECK` constraints enforce `jsonb_typeof(...) = 'array'`, `raw_price >= 0`, `state IN (...)`, and `jsonb_typeof(metadata) = 'object'` even if invalid values bypass `WHERE`; pre-checking with the Node.js validator or running `SELECT` without `WHERE` causes PostgreSQL to reject malformed source payloads cleanly.)*
`ON CONFLICT (id) DO NOTHING` / `ignoreDuplicates: true` ensures re-running the import never creates duplicates or overwrites records later moderated/updated in Postgres.

---

## E. Rollback Strategy

Because this migration introduces a **new** table (`public.listings`) without altering `brand_requests` or `vendor_submissions`, rollback is isolated and non-destructive to existing tables and JSON files:

```sql
-- Rollback for 20261211154500_create_listings_table.sql
BEGIN;

DROP POLICY IF EXISTS "Admins have full access to listings" ON public.listings;
DROP POLICY IF EXISTS "Owners can edit own submitted listings" ON public.listings;
DROP POLICY IF EXISTS "Owners and admins can view non-published listings" ON public.listings;
DROP POLICY IF EXISTS "Public can view published listings" ON public.listings;

DROP TRIGGER IF EXISTS trg_protect_listings_moderation_fields ON public.listings;
DROP TRIGGER IF EXISTS trg_listings_updated_at ON public.listings;

DROP TABLE IF EXISTS public.listings;

DROP FUNCTION IF EXISTS public.protect_listings_moderation_fields();
DROP FUNCTION IF EXISTS public.is_listings_admin();
DROP FUNCTION IF EXISTS public.set_listings_updated_at();

COMMIT;
```

Because FileDb (`src/data/db/listings.json`) is retained during Phase 2, reverting the app code (if cutover has not yet removed fallback) immediately restores FileDb reads/writes.

---

## F. Local PostgreSQL Testing Instructions

> **Verification Status Notice**: The SQL test cases below are **documented test cases prepared for local verification (NOT yet executed)** against a running PostgreSQL/Supabase instance. Do not claim these checks passed until run locally.

### Why `SAVEPOINT` Is Required for Negative SQL Tests
In PostgreSQL, any uncaught error (including an expected RLS violation `42501` or trigger rejection) puts the active transaction into an **aborted state (`25P02`)**, causing all subsequent statements in that transaction to fail until `ROLLBACK`. Wrap each expected-failure statement in `SAVEPOINT <name>; ... ROLLBACK TO SAVEPOINT <name>;` (or a PL/pgSQL `BEGIN ... EXCEPTION WHEN ...` block) so negative assertions are verified cleanly inside one rolled-back transaction.

### Option 1: Supabase Local Stack (Recommended — Matches `supabase/config.jsonc`)
1. Ensure Docker Desktop is running locally.
2. Start local Supabase (never linked remote commands):
   ```bash
   npx supabase start
   ```
3. Reset local DB cleanly from local migrations (applies `supabase/migrations/20261211154500_create_listings_table.sql`):
   ```bash
   npx supabase db reset --local
   ```
4. Run local SQL test cases (host, cross-owner, admin, anonymous, and `service_role` verification inside a rolled-back transaction in `psql` against `postgresql://postgres:postgres@127.0.0.1:54322/postgres`):

```sql
BEGIN;

-- Create disposable test users in local auth.users
INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-1111-1111-111111111111', 'host-a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'host-b@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'admin@example.com')
ON CONFLICT (id) DO NOTHING;

-- Seed as service_role: published item + Host A submitted item + Host B submitted item
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.listings (id, owner_account_id, owner_user_id, media_type, title, parent_network, state, verified)
VALUES
  ('TST-PUB-1', 'acc-ops-1', NULL, 'OOH', 'Published Site', 'Times OOH', 'published', true),
  ('TST-SUB-A', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'OOH', 'Host A Pending', 'HostNet A', 'submitted', false),
  ('TST-SUB-B', '22222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222', 'Print', 'Host B Pending', 'HostNet B', 'submitted', false);

-- 1. ANONYMOUS TEST: sees published only, direct INSERT denied (42501)
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT id FROM public.listings WHERE id IN ('TST-PUB-1', 'TST-SUB-A', 'TST-SUB-B'); -- Expect: TST-PUB-1 only

SAVEPOINT sp_anon_insert;
-- Expect ERROR 42501 (permission/RLS denied), then recover with ROLLBACK TO SAVEPOINT:
INSERT INTO public.listings (id, media_type, title) VALUES ('TST-ANON', 'OOH', 'Hack');
ROLLBACK TO SAVEPOINT sp_anon_insert;

-- 2. AUTHENTICATED HOST A TEST (with spoofed user_metadata.role = 'admin'):
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-1111-1111-111111111111","app_metadata":{"role":"host"},"user_metadata":{"role":"admin"}}',
  true
);
-- Sees published + own submitted only (NOT Host B's TST-SUB-B):
SELECT id FROM public.listings WHERE id IN ('TST-PUB-1', 'TST-SUB-A', 'TST-SUB-B') ORDER BY id;

-- Direct host INSERT must FAIL by RLS (host creation goes through /api/listings/submit via service_role):
SAVEPOINT sp_host_insert;
INSERT INTO public.listings (id, owner_account_id, owner_user_id, media_type, title, state, verified)
VALUES ('TST-HOST-DIRECT', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'Print', 'Bypass Test', 'submitted', false);
ROLLBACK TO SAVEPOINT sp_host_insert;

-- Owner edit of safe field on own submitted listing succeeds:
UPDATE public.listings SET title = 'Updated Host A Title' WHERE id = 'TST-SUB-A'; -- Expect: UPDATE 1

-- Owner moderation / ownership tamper attempts must FAIL (42501):
SAVEPOINT sp_host_publish;
UPDATE public.listings SET state = 'published', verified = true WHERE id = 'TST-SUB-A';
ROLLBACK TO SAVEPOINT sp_host_publish;

SAVEPOINT sp_host_owner_tamper;
UPDATE public.listings SET owner_account_id = 'acc-ops-1', owner_user_id = NULL WHERE id = 'TST-SUB-A';
ROLLBACK TO SAVEPOINT sp_host_owner_tamper;

-- 3. AUTHENTICATED HOST B CROSS-OWNER TEST: cannot read or update Host A's submitted listing
SELECT set_config(
  'request.jwt.claims',
  '{"role":"authenticated","sub":"22222222-2222-2222-2222-222222222222","app_metadata":{"role":"host"}}',
  true
);
SELECT id FROM public.listings WHERE id = 'TST-SUB-A'; -- Expect: 0 rows
UPDATE public.listings SET title = 'Cross-Owner Hijack' WHERE id = 'TST-SUB-A'; -- Expect: UPDATE 0

-- 4. TRUSTED ADMIN TEST (app_metadata.role = 'admin'): sees all, approves, rejects
SELECT set_config(
  'request.jwt.claims',
  '{"role":"authenticated","sub":"33333333-3333-3333-3333-333333333333","app_metadata":{"role":"admin"}}',
  true
);
SELECT id, state FROM public.listings WHERE id IN ('TST-PUB-1', 'TST-SUB-A', 'TST-SUB-B') ORDER BY id; -- Expect: 3 rows
UPDATE public.listings SET state = 'published', verified = true WHERE id = 'TST-SUB-A'; -- Expect: UPDATE 1

-- 5. SERVICE ROLE TEST (/api/listings/submit & /api/admin): inserts submitted row & rejects row
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.listings (id, owner_account_id, owner_user_id, media_type, title, state, verified)
VALUES ('TST-SVC-1', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'Print', 'API Submitted', 'submitted', false); -- Expect: INSERT 0 1
UPDATE public.listings SET state = 'rejected', rejection_reason = 'Rate card illegible' WHERE id = 'TST-SVC-1'; -- Expect: UPDATE 1

ROLLBACK;
```

5. After running the idempotent 100-item import twice against local PostgreSQL, verify final count and IDs:
```sql
SELECT
  count(*) AS total_listings,
  count(*) FILTER (WHERE id ~ '^AD-[0-9]{3}$') AS ad_seed_count,
  count(DISTINCT id) AS unique_id_count
FROM public.listings;
-- Expect: total_listings = 100, ad_seed_count = 100, unique_id_count = 100

SELECT id FROM public.listings ORDER BY id LIMIT 5;
SELECT id FROM public.listings ORDER BY id DESC LIMIT 5;
```

### Option 2: Standalone Local PostgreSQL (`psql`, Without Supabase Docker)
If testing only the DDL syntax on standalone PostgreSQL, Supabase's `auth` schema (`auth.users`, `auth.uid()`, `auth.jwt()`, `auth.role()`) must be stubbed in a disposable local test database first (`CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY);` and stub functions returning test values), plus dummy roles `anon`, `authenticated`, `service_role`. Never run those stubs against any Supabase instance.

---

## G. Security, Compatibility & Unverified Risks

1. **Admin JWT Claim Requirement (`app_metadata.role`)**:
   - `public.is_listings_admin()` relies on `auth.jwt() -> 'app_metadata' ->> 'role' IN ('admin', 'ops')`. Currently, server API routes use `service_role` (`getSupabaseServer()`), which bypasses RLS, and `src/app/api/auth/route.js` sets `app_metadata: { role: 'admin' }` when auto-provisioning `ADMIN_EMAIL`. However, any existing admin user manually created in Supabase without `app_metadata.role` will fail direct-browser RLS checks (though server API routes using `getSupabaseServer()` + `getSessionUser()` will still work).
2. **Legacy `owner_account_id` Ownership Ambiguity**:
   - Existing 100 records in `listings.json` all use `"owner_account_id": "acc-ops-1"`, and `src/data/db/accounts.json` / `users.json` contain 7 local accounts (`acc-*`, `usr-*`) that do **not** have confirmed UUIDs in live Supabase `auth.users`. Imported seed rows will therefore have `owner_user_id = NULL` unless mapped explicitly after verifying live `auth.users` rows.
3. **Admin Moderation Visibility Bug (`GET /api/listings` vs `/admin`)**:
   - Currently `src/app/admin/page.js:337` fetches `/api/listings`, which filters `l.state === "published"`, making `submitted` and `rejected` host listings invisible in the `/admin` Moderation tab. Next phase must expose all states to authenticated admins (e.g. `GET /api/admin?resource=listings` or `GET /api/listings?includeAll=true` gated by `isAdminOrOps(user)`).
   - `src/app/admin/page.js:1694` reads `item.owner_company`, which does not exist in `listings.json` (`owner_company` column added in this schema resolves this once populated/rendered with fallback to `parent_network` / `owner_account_id`).
4. **Admin CSV UI vs API Contract Mismatch**:
   - `src/app/admin/page.js:1777-1789` describes 9 headerless columns (`Title, Media_Type, Parent_Network, Location, Niche, Reach, Price_Band, Price_Day, Formats`), and line `1801` reads `importResult.rowsParsed` and `importResult.insertedCount`.
   - `src/app/api/admin/route.js:92-184` requires a header row with snake_case columns (`title, media_type, parent_network, geography, visibility_metric, reach_source, price_band, formats`), rejects rows lacking `reach_source`, uses naive `line.split(",")`, and returns `{ success, importedCount, errorRows }` (missing `rowsParsed` and `insertedCount`). Both must be aligned in the Phase 2 implementation step.
5. **No Image Upload / Supabase Storage Integration**:
   - Neither `/api/listings/submit` nor `/api/admin` supports file uploads (`image_url` is not collected in `/api/listings/submit` at all). Supporting host image uploads later requires a Supabase Storage bucket and policy configuration.
6. **Unconfirmed Live `saved_listings` & `enquiries` Tables**:
   - Per verified production facts, only `brand_requests` and `vendor_submissions` are confirmed on the live `public` schema right now. Wait to add any cross-table foreign keys until `saved_listings` / `enquiries` are confirmed — and note `src/app/cart/page.jsx:133` writes comma-joined IDs into `enquiries.referenced_listing_id`, which is incompatible with a single-ID foreign key.
7. **Unauthenticated SSR Detail Page State Check**:
   - `src/app/listings/[id]/page.js` currently fetches `db.find("listings", "id", id)` without verifying `listing.state === "published"`. When migrating to Supabase, ensure SSR only exposes `published` listings publicly (or non-published only to owner/admin).

---

## H. Exact Application Files Requiring Changes in Subsequent Implementation Phase

1. [`src/app/api/listings/route.js`](../src/app/api/listings/route.js) — Switch `GET` to Supabase `public.listings` (plus admin-only `?includeAll=true` or state filter so `/admin` sees `submitted` and `rejected` items; keep dev FileDb fallback behind `!isServerSupabaseConfigured() && !isProduction()`).
2. [`src/app/api/listings/submit/route.js`](../src/app/api/listings/submit/route.js) — Switch `POST` to Supabase `public.listings` via `getSupabaseServer()`, setting `owner_user_id` (when `isValidUuid(user.id)`), `owner_account_id`, `owner_company: user.company`, `state: 'submitted'`, `verified: false`, optional `image_url`, and returning explicit DB errors (`500`/`503`).
3. [`src/app/api/admin/route.js`](../src/app/api/admin/route.js) — Switch `publish-listing`, `reject-listing`, and `import-csv` to Supabase `public.listings`; add RFC-4180 quote-safe CSV parsing, support both UI and snake_case headers cleanly, default `reach_source`, and return `{ success, rowsParsed, insertedCount, importedCount, errorRows }`. (Also optionally add `GET` for admin listings/audit/accounts.)
4. [`src/app/admin/page.js`](../src/app/admin/page.js) — Fetch all listing states (`submitted`, `published`, `rejected`) for Moderation tab, fix `owner_company` fallback (`item.owner_company || item.parent_network || item.owner_account_id`), and align CSV format instructions/result rendering with the reconciled `/api/admin` CSV contract.
5. [`src/app/listings/[id]/page.js`](../src/app/listings/[id]/page.js) — Migrate SSR `db.find("listings", "id", id)` and `generateMetadata` to query Supabase `public.listings` (`state = 'published'`, with explicit non-prod FileDb fallback).
6. [`src/app/api/enquiry/route.js`](../src/app/api/enquiry/route.js) — Optional compatibility enhancement: update host `GET` query in the Supabase branch to look up enquiries whose `referenced_listing_id` matches `public.listings` owned by `owner_user_id = user.id`.

