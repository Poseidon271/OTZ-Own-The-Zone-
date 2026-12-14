import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const loaderHookSource = `
const root = ${JSON.stringify(root)};
const path = await import("node:path");
const { pathToFileURL } = await import("node:url");

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "server-only") {
    return { shortCircuit: true, url: "data:text/javascript,export default {};" };
  }
  if (specifier === "next/server") {
    return {
      shortCircuit: true,
      url: "data:text/javascript,export const NextResponse = { json: (body, init = {}) => ({ status: init.status || 200, body }) };",
    };
  }
  if (specifier.startsWith("@/")) {
    let target = path.join(root, "src", specifier.slice(2));
    if (!target.endsWith(".js") && !target.endsWith(".mjs")) target += ".js";
    specifier = pathToFileURL(target).href;
  }
  if (specifier.endsWith("/supabaseServer.js") || specifier.endsWith("/supabaseServer")) {
    return { shortCircuit: true, url: "mock:supabaseServer" };
  }
  if (specifier.endsWith("/envServer.js") || specifier.endsWith("/envServer") || specifier.endsWith("/lib/env.js")) {
    return { shortCircuit: true, url: "mock:envServer" };
  }
  if (specifier.endsWith("/db.js") || specifier.endsWith("/db")) {
    return { shortCircuit: true, url: "mock:db" };
  }
  if (specifier.endsWith("/serverAuth.js") || specifier.endsWith("/serverAuth")) {
    return { shortCircuit: true, url: "mock:serverAuth" };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === "mock:supabaseServer") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        const st = globalThis.__OTZ_P4_STATE__;
        function matchesFilters(row, filters) {
          for (const f of filters) {
            if (f.op === "eq" && row[f.col] !== f.val) return false;
            if (f.op === "in" && !f.vals.includes(row[f.col])) return false;
            if (f.op === "or") {
              const ok = f.expr.split(",").some((part) => {
                if (part.startsWith("user_id.eq.")) return row.user_id === part.slice(11);
                if (part.startsWith("user_email.eq.")) {
                  const target = part.slice(14).replace(/^"|"$/g, "");
                  return row.user_email === target;
                }
                return false;
              });
              if (!ok) return false;
            }
          }
          return true;
        }
        function makeTableQuery(table, clientType) {
          const filters = [];
          let insertRows = null;
          let singleMode = false;
          const chain = {
            select: () => chain,
            eq: (col, val) => { filters.push({ op: "eq", col, val }); return chain; },
            in: (col, vals) => { filters.push({ op: "in", col, vals }); return chain; },
            or: (expr) => { filters.push({ op: "or", expr }); return chain; },
            order: () => chain,
            limit: () => chain,
            insert: (rows) => { insertRows = rows; return chain; },
            maybeSingle: async () => {
              st.calls.push({ kind: "query", clientType, table, filters: [...filters] });
              if (st.queryError) return { data: null, error: st.queryError };
              const source = table === "listings" ? st.sbListings : st.sbEnquiries;
              const matched = source.filter((r) => matchesFilters(r, filters));
              return { data: matched[0] ? structuredClone(matched[0]) : null, error: null };
            },
            then: (resolve) => {
              if (insertRows) {
                st.calls.push({ kind: "insert", clientType, table, count: insertRows.length });
                if (st.queryError) return resolve({ data: null, error: st.queryError });
                const created = insertRows.map((row, idx) => ({
                  id: row.id || ("enq-" + (st.sbEnquiries.length + idx + 1)),
                  created_at: new Date().toISOString(),
                  ...structuredClone(row),
                }));
                if (table === "enquiries") st.sbEnquiries.push(...created);
                return resolve({ data: created, error: null });
              }
              st.calls.push({ kind: "query", clientType, table, filters: [...filters], singleMode });
              if (st.queryError) return resolve({ data: null, error: st.queryError });
              const source = table === "listings" ? st.sbListings : st.sbEnquiries;
              const matched = source.filter((r) => matchesFilters(r, filters)).map((r) => structuredClone(r));
              return resolve({ data: matched, error: null });
            },
          };
          return chain;
        }
        function makeClient(clientType) {
          return {
            from: (table) => makeTableQuery(table, clientType),
            rpc: async (fnName, args) => {
              st.calls.push({ kind: "rpc", clientType, fnName, args: structuredClone(args) });
              if (st.queryError) return { data: null, error: st.queryError };
              if (st.auditFailure) {
                return { data: null, error: { code: "42501", message: "audit_logs write failed (simulated rollback)" } };
              }
              if (fnName === "otz_create_listing_with_audit") {
                const payload = structuredClone(args.p_listing);
                const cleanId = typeof payload?.id === "string" ? payload.id.trim() : "";
                if (!cleanId) {
                  return { data: null, error: { code: "22023", message: "Listing ID is required" } };
                }
                if (typeof payload.raw_price === "number" && payload.raw_price > 9999999999.99) {
                  return { data: null, error: { code: "22003", message: "numeric field overflow" } };
                }
                if (st.sbListings.some((l) => l.id === cleanId)) {
                  return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
                }
                const now = new Date().toISOString();
                const row = {
                  ...payload,
                  id: cleanId,
                  geography: Array.isArray(payload.geography) ? payload.geography : [],
                  niche_tags: Array.isArray(payload.niche_tags) ? payload.niche_tags : [],
                  language: Array.isArray(payload.language) ? payload.language : ["English"],
                  formats: Array.isArray(payload.formats) ? payload.formats : [],
                  sponsorship_tiers: Array.isArray(payload.sponsorship_tiers) ? payload.sponsorship_tiers : [],
                  metadata: payload.metadata && typeof payload.metadata === "object" && !Array.isArray(payload.metadata) ? payload.metadata : {},
                  state: "submitted",
                  verified: false,
                  is_otz_original: false,
                  rejection_reason: null,
                  created_at: now,
                  updated_at: now,
                };
                st.sbListings.push(row);
                st.sbAuditLogs.push({
                  id: "aud-sb-" + (st.sbAuditLogs.length + 1),
                  actor_id: args.p_actor_id,
                  action: "submit_host_listing",
                  entity: "listings",
                  entity_id: row.id,
                  before: null,
                  after: { id: row.id, state: row.state },
                  timestamp: now,
                });
                return { data: structuredClone(row), error: null };
              }
              if (fnName === "otz_moderate_listing_with_audit") {
                if (args.p_state === "published") {
                  if (args.p_action !== "publish_listing" || args.p_verified !== true) {
                    return { data: null, error: { code: "22023", message: "Inconsistent publish moderation parameters" } };
                  }
                } else if (args.p_state === "rejected") {
                  if (args.p_action !== "reject_listing" || args.p_verified !== false || !String(args.p_rejection_reason || "").trim()) {
                    return { data: null, error: { code: "22023", message: "Inconsistent reject moderation parameters" } };
                  }
                } else {
                  return { data: null, error: { code: "22023", message: "Unsupported moderation state" } };
                }
                const idx = st.sbListings.findIndex((l) => l.id === String(args.p_id || "").trim());
                if (idx === -1) {
                  return { data: null, error: { code: "P0002", message: "Listing not found: " + args.p_id } };
                }
                const before = structuredClone(st.sbListings[idx]);
                const now = new Date().toISOString();
                const after = {
                  ...before,
                  state: args.p_state,
                  verified: args.p_state === "published",
                  rejection_reason: args.p_state === "published" ? null : String(args.p_rejection_reason).trim(),
                  updated_at: now,
                };
                st.sbListings[idx] = after;
                st.sbAuditLogs.push({
                  id: "aud-sb-" + (st.sbAuditLogs.length + 1),
                  actor_id: args.p_actor_id,
                  action: args.p_action,
                  entity: "listings",
                  entity_id: after.id,
                  before: { state: before.state, verified: before.verified, rejection_reason: before.rejection_reason || null },
                  after: { state: after.state, verified: after.verified, rejection_reason: after.rejection_reason },
                  timestamp: now,
                });
                return { data: structuredClone(after), error: null };
              }
              if (fnName === "otz_bulk_import_listings_with_audit") {
                const incoming = args.p_listings || [];
                const existingSet = new Set(st.sbListings.map((l) => l.id));
                const seenBatch = new Set();
                for (const item of incoming) {
                  const cleanId = typeof item?.id === "string" ? item.id.trim() : "";
                  if (!cleanId) {
                    return { data: null, error: { code: "22023", message: "Every bulk import record must contain a non-empty listing ID" } };
                  }
                  if (typeof item.raw_price === "number" && item.raw_price > 9999999999.99) {
                    return { data: null, error: { code: "22003", message: "numeric field overflow" } };
                  }
                  if (seenBatch.has(cleanId) || existingSet.has(cleanId)) {
                    return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
                  }
                  seenBatch.add(cleanId);
                }
                const now = new Date().toISOString();
                const created = incoming.map((item) => ({
                  ...structuredClone(item),
                  id: item.id.trim(),
                  state: "published",
                  verified: true,
                  rejection_reason: null,
                  created_at: now,
                  updated_at: now,
                }));
                st.sbListings.push(...created);
                st.sbAuditLogs.push({
                  id: "aud-sb-" + (st.sbAuditLogs.length + 1),
                  actor_id: args.p_actor_id,
                  action: "csv_bulk_import",
                  entity: "listings",
                  entity_id: null,
                  before: null,
                  after: { count: created.length, ids: created.map((r) => r.id) },
                  timestamp: now,
                });
                return { data: structuredClone(created), error: null };
              }
              return { data: null, error: { code: "PGRST202", message: "Unknown RPC: " + fnName } };
            },
          };
        }
        export const isServerSupabaseConfigured = () => st.configured;
        export const getSupabasePublicServer = () => makeClient("public");
        export const getSupabaseServer = () => makeClient("service");
      \`,
    };
  }
  if (url === "mock:envServer") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        export const isProduction = () => globalThis.__OTZ_P4_STATE__.prod;
        export const isValidUuid = (v) => typeof v === "string" && UUID_RE.test(v.trim());
        export const buildOwnerOrFilter = (user, emailCol = "email") => {
          const parts = [];
          if (user && isValidUuid(user.id)) parts.push("user_id.eq." + user.id.trim());
          const clean = typeof user?.email === "string" ? user.email.trim().toLowerCase() : "";
          if (clean) parts.push(emailCol + '.eq."' + clean + '"');
          return parts.length ? parts.join(",") : null;
        };
      \`,
    };
  }
  if (url === "mock:db") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        const st = globalThis.__OTZ_P4_STATE__;
        export const db = {
          get: (t, pred) => {
            const arr = st.fileDb[t] || [];
            return (pred ? arr.filter(pred) : arr).map((r) => structuredClone(r));
          },
          find: (t, key, val) => {
            const found = (st.fileDb[t] || []).find((r) => r[key] === val);
            return found ? structuredClone(found) : null;
          },
          insert: (t, rec) => {
            if (t === "audit_logs" && st.auditFailure) {
              throw new Error("Simulated FileDb audit failure");
            }
            if (!st.fileDb[t]) st.fileDb[t] = [];
            const id = rec.id || (t.slice(0, 3) + "-" + (st.fileDb[t].length + 1));
            const row = { ...structuredClone(rec), id, created_at: new Date().toISOString() };
            st.fileDb[t].push(row);
            return structuredClone(row);
          },
          update: (t, key, val, updates) => {
            const arr = st.fileDb[t] || [];
            let updated = null;
            st.fileDb[t] = arr.map((r) => {
              if (r[key] === val) {
                updated = { ...r, ...structuredClone(updates), updated_at: new Date().toISOString() };
                return updated;
              }
              return r;
            });
            return updated ? structuredClone(updated) : null;
          },
          delete: (t, key, val) => {
            const arr = st.fileDb[t] || [];
            const beforeLen = arr.length;
            st.fileDb[t] = arr.filter((r) => r[key] !== val);
            return st.fileDb[t].length !== beforeLen;
          },
        };
      \`,
    };
  }
  if (url === "mock:serverAuth") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export const getSessionUser = async () => globalThis.__OTZ_P4_STATE__.sessionUser;
        export const isAdminOrOps = (u) => Boolean(u && (u.role === "admin" || u.role === "ops"));
        export const enforceCsrf = () => null;
        export const revokeAdminSessionsByEmail = async () => true;
      \`,
    };
  }
  return nextLoad(url, context);
}
`;

register("data:text/javascript;base64," + Buffer.from(loaderHookSource).toString("base64"));

const HOST_UUID_1 = "11111111-1111-4111-8111-111111111111";
const HOST_UUID_2 = "22222222-2222-4222-8222-222222222222";
const ADMIN_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BRAND_UUID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function resetState(overrides = {}) {
  const fresh = {
    configured: true,
    prod: true,
    queryError: null,
    auditFailure: false,
    sessionUser: null,
    calls: [],
    sbListings: [
      {
        id: "AD-001",
        owner_account_id: "acc-ops-1",
        owner_user_id: null,
        owner_company: "OTZ Ops",
        media_type: "Print",
        title: "Times of India Bangalore Front Page",
        parent_network: "Times of India",
        geography: ["Bengaluru"],
        niche_tags: ["Real Estate"],
        language: ["English"],
        formats: ["Full Page"],
        visibility_metric: "1.2M readers",
        reach_source: "IRS Verified",
        price_band: "₹2L - ₹10L",
        raw_price: 450000,
        sponsorship_tiers: [],
        state: "published",
        verified: true,
        is_otz_original: false,
        rejection_reason: null,
        metadata: {},
      },
      {
        id: "lst-host1-sub",
        owner_account_id: HOST_UUID_1,
        owner_user_id: HOST_UUID_1,
        owner_company: "Host One Media",
        media_type: "OOH",
        title: "Host 1 Pending Billboard",
        parent_network: "Metro OOH",
        geography: ["Mumbai"],
        niche_tags: ["FMCG"],
        language: ["English"],
        formats: ["Static"],
        visibility_metric: "300K views",
        reach_source: "Platform Insights",
        price_band: "₹50K - ₹2L",
        raw_price: 75000,
        sponsorship_tiers: [],
        state: "submitted",
        verified: false,
        is_otz_original: false,
        rejection_reason: null,
        metadata: {},
      },
      {
        id: "lst-host1-pub",
        owner_account_id: HOST_UUID_1,
        owner_user_id: HOST_UUID_1,
        owner_company: "Host One Media",
        media_type: "OOH",
        title: "Host 1 Live Gantry",
        parent_network: "Metro OOH",
        geography: ["Mumbai"],
        niche_tags: ["FMCG"],
        language: ["English"],
        formats: ["Digital"],
        visibility_metric: "500K views",
        reach_source: "Platform Insights",
        price_band: "₹50K - ₹2L",
        raw_price: 95000,
        sponsorship_tiers: [],
        state: "published",
        verified: true,
        is_otz_original: false,
        rejection_reason: null,
        metadata: {},
      },
      {
        id: "lst-host2-pub",
        owner_account_id: HOST_UUID_2,
        owner_user_id: HOST_UUID_2,
        owner_company: "Host Two Media",
        media_type: "Radio",
        title: "Host 2 Morning Show",
        parent_network: "City FM",
        geography: ["Delhi"],
        niche_tags: ["Retail"],
        language: ["Hindi"],
        formats: ["Per 10 Sec"],
        visibility_metric: "250K listeners",
        reach_source: "RAM Data",
        price_band: "₹10K - ₹50K",
        raw_price: 30000,
        sponsorship_tiers: [],
        state: "published",
        verified: true,
        is_otz_original: false,
        rejection_reason: null,
        metadata: {},
      },
      {
        id: "lst-archived-1",
        owner_account_id: HOST_UUID_1,
        owner_user_id: HOST_UUID_1,
        owner_company: "Host One Media",
        media_type: "Digital",
        title: "Archived Campaign Slot",
        parent_network: "Net",
        geography: ["National"],
        niche_tags: ["Tech"],
        language: ["English"],
        formats: ["Banner"],
        visibility_metric: "100K",
        reach_source: "Internal",
        price_band: "₹10K - ₹50K",
        raw_price: 20000,
        sponsorship_tiers: [],
        state: "archived",
        verified: false,
        is_otz_original: false,
        rejection_reason: null,
        metadata: {},
      },
    ],
    sbEnquiries: [
      {
        id: "enq-h1",
        user_id: BRAND_UUID,
        account_id: BRAND_UUID,
        type: "listing",
        source: "listing-detail-lst-host1-pub",
        referenced_listing_id: "lst-host1-pub",
        listing_title: "Host 1 Live Gantry",
        user_name: "Brand Buyer",
        user_email: "buyer@brand.test",
        user_phone: "9999999999",
        user_company: "Brand Corp",
        message: "Need Q4 slots",
        stage: "Enquiry received",
        created_at: new Date().toISOString(),
      },
      {
        id: "enq-h2",
        user_id: BRAND_UUID,
        account_id: BRAND_UUID,
        type: "listing",
        source: "listing-detail-lst-host2-pub",
        referenced_listing_id: "lst-host2-pub",
        listing_title: "Host 2 Morning Show",
        user_name: "Other Brand",
        user_email: "other@brand.test",
        user_phone: "8888888888",
        user_company: "Other Corp",
        message: "Interested in radio",
        stage: "Enquiry received",
        created_at: new Date().toISOString(),
      },
    ],
    sbAuditLogs: [],
    fileDb: {
      listings: [
        {
          id: "AD-001",
          owner_account_id: "acc-ops-1",
          media_type: "Print",
          title: "FileDb Pub",
          parent_network: "Times",
          geography: ["Bengaluru"],
          niche_tags: ["Real Estate"],
          language: ["English"],
          formats: ["Full Page"],
          visibility_metric: "1M",
          reach_source: "IRS",
          price_band: "₹2L - ₹10L",
          raw_price: 100000,
          sponsorship_tiers: [],
          state: "published",
          verified: true,
          is_otz_original: false,
          metadata: {},
        },
      ],
      enquiries: [],
      audit_logs: [],
      users: [],
      accounts: [],
    },
    ...overrides,
  };
  if (!globalThis.__OTZ_P4_STATE__) {
    globalThis.__OTZ_P4_STATE__ = fresh;
  } else {
    Object.assign(globalThis.__OTZ_P4_STATE__, fresh);
  }
}

resetState();

const { parseListingsCsv } = await import(
  pathToFileURL(path.join(root, "src/lib/csvParser.js")).href
);
const repo = await import(
  pathToFileURL(path.join(root, "src/lib/listingsRepository.js")).href
);
const listingsApi = await import(
  pathToFileURL(path.join(root, "src/app/api/listings/route.js")).href
);
const submitApi = await import(
  pathToFileURL(path.join(root, "src/app/api/listings/submit/route.js")).href
);
const adminApi = await import(
  pathToFileURL(path.join(root, "src/app/api/admin/route.js")).href
);
const enquiryApi = await import(
  pathToFileURL(path.join(root, "src/app/api/enquiry/route.js")).href
);

function validHostBody(overrides = {}) {
  return {
    title: "Airport Digital Totem Terminal 3",
    media_type: "OOH",
    parent_network: "Delhi Airport Media",
    geography: ["Delhi-NCR"],
    niche_tags: ["Luxury", "Travel"],
    language: ["English"],
    visibility_metric: "900,000 passengers/mo",
    reach_source: "Airport Footfall Audit",
    price_band: "₹2L - ₹10L",
    raw_price: 250000,
    formats: ["Digital Loop", "Full Screen"],
    specs: "4K vertical LED",
    ...overrides,
  };
}

// ============================================================================
// HOST SUBMISSION TESTS
// ============================================================================

test("Host submission rejects unauthenticated (401) and non-host roles (403)", async () => {
  resetState({ sessionUser: null });
  const unauth = await submitApi.POST(
    new Request("http://localhost/api/listings/submit", {
      method: "POST",
      body: JSON.stringify(validHostBody()),
    })
  );
  assert.equal(unauth.status, 401);

  resetState({ sessionUser: { id: BRAND_UUID, account_id: BRAND_UUID, role: "brand" } });
  const nonHost = await submitApi.POST(
    new Request("http://localhost/api/listings/submit", {
      method: "POST",
      body: JSON.stringify(validHostBody()),
    })
  );
  assert.equal(nonHost.status, 403);
});

test("Host submission validates raw_price, arrays, and missing fields without silent 50000", async () => {
  resetState({ sessionUser: { id: HOST_UUID_1, account_id: HOST_UUID_1, role: "host", company: "Host One" } });

  for (const badPrice of [-1, "abc", "", null, 1e15, 12.345]) {
    const res = await submitApi.POST(
      new Request("http://localhost/api/listings/submit", {
        method: "POST",
        body: JSON.stringify(validHostBody({ raw_price: badPrice })),
      })
    );
    assert.equal(res.status, 400);
  }

  for (const badArrays of [
    { geography: "Mumbai" },
    { niche_tags: [123] },
    { formats: [] },
    { title: "   " },
  ]) {
    const res = await submitApi.POST(
      new Request("http://localhost/api/listings/submit", {
        method: "POST",
        body: JSON.stringify(validHostBody(badArrays)),
      })
    );
    assert.equal(res.status, 400);
  }
});

test("Host submission derives ownership from session, ignores client overrides, and hides from public APIs", async () => {
  resetState({
    sessionUser: {
      id: HOST_UUID_1,
      account_id: HOST_UUID_1,
      role: "host",
      company: "Verified Host Co",
    },
  });

  const res = await submitApi.POST(
    new Request("http://localhost/api/listings/submit", {
      method: "POST",
      body: JSON.stringify(
        validHostBody({
          raw_price: 0,
          id: "AD-001",
          owner_user_id: HOST_UUID_2,
          owner_account_id: "spoofed-acc",
          state: "published",
          verified: true,
          is_otz_original: true,
        })
      ),
    })
  );

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.ok(res.body.listingId.startsWith("lst-"));
  assert.notEqual(res.body.listingId, "AD-001");

  const stored = globalThis.__OTZ_P4_STATE__.sbListings.find((l) => l.id === res.body.listingId);
  assert.equal(stored.owner_user_id, HOST_UUID_1);
  assert.equal(stored.owner_account_id, HOST_UUID_1);
  assert.equal(stored.state, "submitted");
  assert.equal(stored.verified, false);
  assert.equal(stored.is_otz_original, false);
  assert.equal(stored.raw_price, 0);
  assert.equal(globalThis.__OTZ_P4_STATE__.sbAuditLogs.length, 1);
  assert.equal(globalThis.__OTZ_P4_STATE__.sbAuditLogs[0].action, "submit_host_listing");

  // Confirm hidden from public APIs
  const pubSingle = await listingsApi.GET(
    new Request(`http://localhost/api/listings?id=${res.body.listingId}`)
  );
  assert.equal(pubSingle.status, 404);
  const pubList = await listingsApi.GET(new Request("http://localhost/api/listings"));
  assert.equal(pubList.body.listings.some((l) => l.id === res.body.listingId), false);
});

// ============================================================================
// ADMIN MODERATION TESTS
// ============================================================================

test("Admin moderation rejects unauthenticated (401), non-admins (403), missing IDs (404), and ownership tampering (400)", async () => {
  resetState({ sessionUser: null });
  const unauthAdmin = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({ action: "publish-listing", id: "lst-host1-sub" }),
    })
  );
  assert.equal(unauthAdmin.status, 401);

  resetState({ sessionUser: { id: HOST_UUID_1, role: "host" } });
  const nonAdmin = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({ action: "publish-listing", id: "lst-host1-sub" }),
    })
  );
  assert.equal(nonAdmin.status, 403);

  resetState({ sessionUser: { id: ADMIN_UUID, role: "admin" } });
  const missing = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({ action: "publish-listing", id: "nonexistent-id" }),
    })
  );
  assert.equal(missing.status, 404);

  await assert.rejects(
    () =>
      repo.updateListingModeration(
        "lst-host1-sub",
        { state: "published", owner_user_id: HOST_UUID_2 },
        { id: ADMIN_UUID }
      ),
    (err) => err.status === 400
  );
});

test("Admin moderation reject validates reason, resets verified=false, and publish clears rejection_reason", async () => {
  resetState({ sessionUser: { id: ADMIN_UUID, role: "admin" } });

  const blankReason = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({ action: "reject-listing", id: "lst-host1-pub", reason: "   " }),
    })
  );
  assert.equal(blankReason.status, 400);

  // Reject a previously published listing -> verified must become false
  const rej = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({
        action: "reject-listing",
        id: "lst-host1-pub",
        reason: "Rate card outdated",
      }),
    })
  );
  assert.equal(rej.status, 200);
  const afterReject = globalThis.__OTZ_P4_STATE__.sbListings.find((l) => l.id === "lst-host1-pub");
  assert.equal(afterReject.state, "rejected");
  assert.equal(afterReject.verified, false);
  assert.equal(afterReject.rejection_reason, "Rate card outdated");

  // Re-publish -> verified=true and rejection_reason cleared
  const pub = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({ action: "publish-listing", id: "lst-host1-pub" }),
    })
  );
  assert.equal(pub.status, 200);
  const afterPublish = globalThis.__OTZ_P4_STATE__.sbListings.find((l) => l.id === "lst-host1-pub");
  assert.equal(afterPublish.state, "published");
  assert.equal(afterPublish.verified, true);
  assert.equal(afterPublish.rejection_reason, null);
  assert.equal(globalThis.__OTZ_P4_STATE__.sbAuditLogs.length, 2);
});

// ============================================================================
// CSV IMPORT TESTS
// ============================================================================

test("CSV parser handles quoted commas, escaped quotes, CRLF, and rejects bad inputs cleanly", async () => {
  const csv = [
    "id,title,media_type,parent_network,geography,niche_tags,language,visibility_metric,reach_source,price_band,raw_price,formats",
    'CSV-1,"Billboard, ""Prime"" Block",OOH,"Times Media, India",Mumbai;Pune,FMCG,English;Hindi,500K views,Platform Insights,"₹10K - ₹50K",15000,"15s Slot;Static"',
  ].join("\r\n");

  const parsed = parseListingsCsv(csv);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.rowsParsed, 1);
  assert.equal(parsed.rows[0].title, 'Billboard, "Prime" Block');
  assert.equal(parsed.rows[0].parent_network, "Times Media, India");
  assert.deepEqual(parsed.rows[0].geography, ["Mumbai", "Pune"]);
  assert.equal(parsed.rows[0].raw_price, 15000);

  // Missing required header
  const missingHdr = parseListingsCsv("title,media_type\r\nTest,OOH");
  assert.equal(missingHdr.valid, false);
  assert.match(missingHdr.error, /Missing required CSV header/);

  // Invalid numeric price (no silent 50000 default)
  const badPrice = parseListingsCsv(
    "title,media_type,parent_network,geography,visibility_metric,reach_source,price_band,raw_price,formats\n" +
      "A,OOH,Net,Mumbai,100K,IRS,Band,not-a-number,Slot"
  );
  assert.equal(badPrice.valid, false);
  assert.match(badPrice.errorRows[0].error, /raw_price/);

  // Duplicate IDs within batch
  const dupBatch = parseListingsCsv(
    "id,title,media_type,parent_network,geography,visibility_metric,reach_source,price_band,raw_price,formats\n" +
      "DUP-1,A,OOH,Net,Mumbai,100K,IRS,Band,1000,Slot\n" +
      "DUP-1,B,OOH,Net,Delhi,100K,IRS,Band,2000,Slot"
  );
  assert.equal(dupBatch.valid, false);
  assert.match(dupBatch.errorRows[0].error, /Duplicate listing ID "DUP-1"/);
});

test("CSV import endpoint performs atomic all-or-nothing batch insert and rejects existing DB ID conflicts", async () => {
  resetState({ sessionUser: { id: ADMIN_UUID, account_id: "acc-admin-1", role: "admin" } });
  const initialCount = globalThis.__OTZ_P4_STATE__.sbListings.length;

  // Row 1 valid, Row 2 invalid -> ZERO rows inserted
  const partialFail = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({
        action: "import-csv",
        csvText: [
          "id,title,media_type,parent_network,geography,visibility_metric,reach_source,price_band,raw_price,formats",
          "NEW-1,Valid One,OOH,Net,Mumbai,100K,IRS,Band,1000,Slot",
          "NEW-2,Bad Price,OOH,Net,Mumbai,100K,IRS,Band,-50,Slot",
        ].join("\r\n"),
      }),
    })
  );
  assert.equal(partialFail.status, 400);
  assert.equal(partialFail.body.importedCount, 0);
  assert.equal(globalThis.__OTZ_P4_STATE__.sbListings.length, initialCount);

  // Conflict against existing AD-001 -> 409 conflict, zero rows inserted
  const conflict = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({
        action: "import-csv",
        csvText: [
          "id,title,media_type,parent_network,geography,visibility_metric,reach_source,price_band,raw_price,formats",
          "NEW-OK,Valid One,OOH,Net,Mumbai,100K,IRS,Band,1000,Slot",
          "AD-001,Conflict Row,Print,Times,Bengaluru,1M,IRS,Band,450000,Full Page",
        ].join("\n"),
      }),
    })
  );
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.importedCount, 0);
  assert.equal(globalThis.__OTZ_P4_STATE__.sbListings.length, initialCount);

  // Valid multi-row batch with quoted commas -> all inserted + UI contract fields present
  const ok = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({
        action: "import-csv",
        csvText: [
          "id,title,media_type,parent_network,geography,visibility_metric,reach_source,price_band,raw_price,formats",
          'CSV-10,"Metro, North",OOH,Metro Net,Delhi,400K,IRS,"₹10K - ₹50K",15000,Slot',
          "CSV-11,TV Spot,TV,Star Net,National,1M,BARC,₹10L+,120000,30s Spot",
        ].join("\r\n"),
      }),
    })
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.body.success, true);
  assert.equal(ok.body.importedCount, 2);
  assert.equal(ok.body.rowsParsed, 2);
  assert.deepEqual(ok.body.errorRows, []);
  assert.equal(globalThis.__OTZ_P4_STATE__.sbListings.length, initialCount + 2);
  assert.equal(globalThis.__OTZ_P4_STATE__.sbAuditLogs[0].action, "csv_bulk_import");
});

// ============================================================================
// ENQUIRY INTEGRATION TESTS
// ============================================================================

test("Enquiries accept published listings with DB-resolved title, reject unpublished/unknown, and preserve static catalog IDs", async () => {
  resetState({ sessionUser: { id: BRAND_UUID, account_id: BRAND_UUID, role: "brand", email: "b@t.com" } });

  // Published operational listing -> ignores spoofed client listing_title
  const pubRes = await enquiryApi.POST(
    new Request("http://localhost/api/enquiry", {
      method: "POST",
      body: JSON.stringify({
        referenced_listing_id: "AD-001",
        listing_title: "Spoofed Client Title",
        message: "Requesting availability",
      }),
    })
  );
  assert.equal(pubRes.status, 200);
  const created = globalThis.__OTZ_P4_STATE__.sbEnquiries.at(-1);
  assert.equal(created.listing_title, "Times of India Bangalore Front Page");

  // Unpublished states (submitted / archived) & nonexistent operational ID rejected
  const subRes = await enquiryApi.POST(
    new Request("http://localhost/api/enquiry", {
      method: "POST",
      body: JSON.stringify({ referenced_listing_id: "lst-host1-sub", message: "Hi" }),
    })
  );
  assert.equal(subRes.status, 400);

  const archRes = await enquiryApi.POST(
    new Request("http://localhost/api/enquiry", {
      method: "POST",
      body: JSON.stringify({ referenced_listing_id: "lst-archived-1", message: "Hi" }),
    })
  );
  assert.equal(archRes.status, 400);

  // Also test explicitly rejected listing state
  globalThis.__OTZ_P4_STATE__.sbListings.push({
    id: "lst-rejected-1",
    title: "Rejected Zone",
    state: "rejected",
  });
  const rejRes = await enquiryApi.POST(
    new Request("http://localhost/api/enquiry", {
      method: "POST",
      body: JSON.stringify({ referenced_listing_id: "lst-rejected-1", message: "Hi" }),
    })
  );
  assert.equal(rejRes.status, 400);

  const unknownRes = await enquiryApi.POST(
    new Request("http://localhost/api/enquiry", {
      method: "POST",
      body: JSON.stringify({ referenced_listing_id: "AD-9999", message: "Hi" }),
    })
  );
  assert.equal(unknownRes.status, 404);

  // Static catalog ID preserved
  const staticRes = await enquiryApi.POST(
    new Request("http://localhost/api/enquiry", {
      method: "POST",
      body: JSON.stringify({
        referenced_listing_id: "mkt-news-times-of-india",
        listing_title: "The Times of India (Newspaper)",
        message: "Book front page",
      }),
    })
  );
  assert.equal(staticRes.status, 200);
});

test("Host GET /api/enquiry returns only enquiries for that host's listings", async () => {
  resetState({ sessionUser: { id: HOST_UUID_1, account_id: HOST_UUID_1, role: "host" } });

  const hostRes = await enquiryApi.GET(new Request("http://localhost/api/enquiry"));
  assert.equal(hostRes.status, 200);
  assert.equal(hostRes.body.enquiries.length, 1);
  assert.equal(hostRes.body.enquiries[0].id, "enq-h1");
  assert.equal(hostRes.body.enquiries[0].brandName, "Brand Buyer");

  // Host 1 probing Host 2's listingId directly receives empty list
  const probeRes = await enquiryApi.GET(
    new Request("http://localhost/api/enquiry?listingId=lst-host2-pub")
  );
  assert.equal(probeRes.status, 200);
  assert.equal(probeRes.body.enquiries.length, 0);
});

// ============================================================================
// REPOSITORY & FAILURE ISOLATION TESTS
// ============================================================================

test("Repository handles Supabase failure without JSON fallback, production fail-closed, dev fallback, and audit failures", async () => {
  // 1. Audit failure prevents success & leaves zero partial listing rows
  resetState({
    auditFailure: true,
    sessionUser: { id: HOST_UUID_1, account_id: HOST_UUID_1, role: "host" },
  });
  const countBefore = globalThis.__OTZ_P4_STATE__.sbListings.length;
  const auditErrRes = await submitApi.POST(
    new Request("http://localhost/api/listings/submit", {
      method: "POST",
      body: JSON.stringify(validHostBody()),
    })
  );
  assert.equal(auditErrRes.status, 503);
  assert.equal(globalThis.__OTZ_P4_STATE__.sbListings.length, countBefore);

  // 2. Supabase query failure does not fall back to FileDb JSON
  resetState({
    configured: true,
    prod: false,
    queryError: { code: "08006", message: "connection failure" },
    sessionUser: { id: ADMIN_UUID, role: "admin" },
  });
  const dbFail = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({ action: "publish-listing", id: "AD-001" }),
    })
  );
  assert.equal(dbFail.status, 503);

  // 3. Production unconfigured fails closed
  resetState({
    configured: false,
    prod: true,
    sessionUser: { id: HOST_UUID_1, account_id: HOST_UUID_1, role: "host" },
  });
  await assert.rejects(
    () => repo.createListing(validHostBody(), { id: HOST_UUID_1, account_id: HOST_UUID_1 }),
    (err) => err.status === 503
  );

  // 4. Development unconfigured uses FileDb fallback cleanly
  resetState({
    configured: false,
    prod: false,
    sessionUser: { id: HOST_UUID_1, account_id: HOST_UUID_1, role: "host" },
  });
  const devCreated = await repo.createListing(
    validHostBody({ owner_user_id: HOST_UUID_2, state: "published", verified: true }),
    { id: HOST_UUID_1, account_id: HOST_UUID_1, company: "Dev Host" }
  );
  assert.equal(devCreated.state, "submitted");
  assert.equal(devCreated.verified, false);
  assert.equal(devCreated.owner_user_id, UUID_REGEX.test(HOST_UUID_1) ? HOST_UUID_1 : null);
  assert.equal(globalThis.__OTZ_P4_STATE__.fileDb.listings.length, 2);
  assert.equal(globalThis.__OTZ_P4_STATE__.fileDb.audit_logs.length, 1);
});

// ============================================================================
// PHASE 4 REVIEW HARDENING TESTS
// ============================================================================

test("Contradictory moderation inputs (verified mismatch, invalid action) and blank/whitespace IDs are rejected", async () => {
  resetState({ sessionUser: { id: ADMIN_UUID, role: "admin" } });

  await assert.rejects(
    () =>
      repo.updateListingModeration(
        "lst-host1-sub",
        { state: "published", verified: false },
        { id: ADMIN_UUID }
      ),
    (err) => err.status === 400
  );

  await assert.rejects(
    () =>
      repo.updateListingModeration(
        "lst-host1-pub",
        { state: "rejected", verified: true, rejection_reason: "Invalid" },
        { id: ADMIN_UUID }
      ),
    (err) => err.status === 400
  );

  await assert.rejects(
    () => repo.updateListingModeration("   ", { state: "published" }, { id: ADMIN_UUID }),
    (err) => err.status === 400
  );

  await assert.rejects(
    () =>
      repo.bulkInsertListings(
        [{ ...validHostBody(), id: "   " }],
        { id: ADMIN_UUID, account_id: "acc-admin-1" }
      ),
    (err) => err.status === 400
  );

  // Direct RPC contract also rejects invalid action / verified mismatch
  const sb = await import("mock:supabaseServer").then((m) => m.getSupabaseServer());
  const badRpcAction = await sb.rpc("otz_moderate_listing_with_audit", {
    p_id: "lst-host1-sub",
    p_state: "published",
    p_verified: true,
    p_rejection_reason: null,
    p_actor_id: ADMIN_UUID,
    p_action: "bogus_action",
  });
  assert.equal(badRpcAction.error.code, "22023");

  const badRpcVerified = await sb.rpc("otz_moderate_listing_with_audit", {
    p_id: "lst-host1-sub",
    p_state: "published",
    p_verified: false,
    p_rejection_reason: null,
    p_actor_id: ADMIN_UUID,
    p_action: "publish_listing",
  });
  assert.equal(badRpcVerified.error.code, "22023");
});

test("JSON null values normalize safely in create RPC and SQLSTATE 22003 numeric overflow maps to 400", async () => {
  resetState();
  const sb = await import("mock:supabaseServer").then((m) => m.getSupabaseServer());

  // Direct RPC call with explicit JSON nulls on array & metadata keys
  const nullJsonRes = await sb.rpc("otz_create_listing_with_audit", {
    p_listing: {
      id: "  lst-json-null-1  ",
      title: "JSON Null Check",
      media_type: "Print",
      parent_network: "Net",
      geography: null,
      niche_tags: null,
      language: null,
      formats: null,
      sponsorship_tiers: null,
      metadata: null,
      raw_price: 5000,
    },
    p_actor_id: HOST_UUID_1,
  });
  assert.equal(nullJsonRes.error, null);
  assert.equal(nullJsonRes.data.id, "lst-json-null-1");
  assert.deepEqual(nullJsonRes.data.geography, []);
  assert.deepEqual(nullJsonRes.data.language, ["English"]);
  assert.deepEqual(nullJsonRes.data.metadata, {});

  // Whitespace-only ID in RPC returns 22023
  const blankIdRpc = await sb.rpc("otz_create_listing_with_audit", {
    p_listing: { id: "   ", title: "X" },
    p_actor_id: HOST_UUID_1,
  });
  assert.equal(blankIdRpc.error.code, "22023");

  // Repository rejects numeric overflow upfront AND maps Postgres 22003 to HTTP 400
  resetState({ sessionUser: { id: HOST_UUID_1, account_id: HOST_UUID_1, role: "host" } });
  await assert.rejects(
    () => repo.createListing(validHostBody({ raw_price: 10000000000 }), { id: HOST_UUID_1, account_id: HOST_UUID_1 }),
    (err) => err.status === 400
  );

  resetState({
    queryError: { code: "22003", message: "numeric field overflow" },
    sessionUser: { id: HOST_UUID_1, account_id: HOST_UUID_1, role: "host" },
  });
  const overflowResp = await submitApi.POST(
    new Request("http://localhost/api/listings/submit", {
      method: "POST",
      body: JSON.stringify(validHostBody()),
    })
  );
  assert.equal(overflowResp.status, 400);
});

test("Large CSV import chunks conflict pre-checks (<=100 IDs per query) and inserts atomically in one RPC", async () => {
  resetState({ sessionUser: { id: ADMIN_UUID, account_id: "acc-admin-1", role: "admin" } });
  const initialCount = globalThis.__OTZ_P4_STATE__.sbListings.length;

  const header = "id,title,media_type,parent_network,geography,visibility_metric,reach_source,price_band,raw_price,formats";
  const rows = [];
  for (let i = 1; i <= 250; i++) {
    rows.push(`LARGE-${i},Listing ${i},OOH,Net,Mumbai,100K,IRS,Band,1000,Static`);
  }

  const res = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({
        action: "import-csv",
        csvText: [header, ...rows].join("\n"),
      }),
    })
  );

  assert.equal(res.status, 200);
  assert.equal(res.body.importedCount, 250);
  assert.equal(res.body.rowsParsed, 250);
  assert.equal(globalThis.__OTZ_P4_STATE__.sbListings.length, initialCount + 250);

  const conflictQueries = globalThis.__OTZ_P4_STATE__.calls.filter(
    (c) => c.kind === "query" && c.table === "listings" && c.filters.some((f) => f.op === "in")
  );
  assert.equal(conflictQueries.length, 3);
  const chunkSizes = conflictQueries.map((q) => q.filters.find((f) => f.op === "in").vals.length);
  assert.deepEqual(chunkSizes, [100, 100, 50]);

  const rpcCalls = globalThis.__OTZ_P4_STATE__.calls.filter(
    (c) => c.kind === "rpc" && c.fnName === "otz_bulk_import_listings_with_audit"
  );
  assert.equal(rpcCalls.length, 1);

  // Conflict at row 245 must fail whole batch with 409 and zero new rows
  const conflictRows = [...rows.slice(0, 244), "AD-001,Conflict 245,Print,Times,Bengaluru,1M,IRS,Band,450000,Full Page"];
  const beforeConflict = globalThis.__OTZ_P4_STATE__.sbListings.length;
  const conflictRes = await adminApi.POST(
    new Request("http://localhost/api/admin", {
      method: "POST",
      body: JSON.stringify({
        action: "import-csv",
        csvText: [header, ...conflictRows.map((line, idx) => (idx < 244 ? line.replace("LARGE-", "LARGE2-") : line))].join("\n"),
      }),
    })
  );
  assert.equal(conflictRes.status, 409);
  assert.equal(globalThis.__OTZ_P4_STATE__.sbListings.length, beforeConflict);
});

test("Phase 4 SQL migration contains required preflight check, privileges, JSONB null handling, and RPC guards", () => {
  const sql = fs.readFileSync(
    path.join(root, "supabase/migrations/20261213210000_create_audit_logs_and_listing_rpcs.sql"),
    "utf8"
  );

  // 1. Preflight check for pre-existing incompatible public.audit_logs
  assert.match(sql, /to_regclass\('public\.audit_logs'\)\s+IS NOT NULL/i);
  assert.match(sql, /information_schema\.columns/i);
  for (const col of ["'id'", "'actor_id'", "'action'", "'entity'", "'entity_id'", "'before'", "'after'", "'metadata'", "'timestamp'", "'created_at'"]) {
    assert.ok(sql.includes(col), `Expected preflight column check for ${col}`);
  }
  assert.match(sql, /Existing public\.audit_logs table is incompatible/i);

  // 2. Privilege isolation on public.audit_logs & RPC functions
  assert.match(sql, /REVOKE ALL ON public\.audit_logs FROM PUBLIC, anon, authenticated;/i);
  assert.match(sql, /GRANT SELECT ON public\.audit_logs TO authenticated;/i);
  assert.match(sql, /GRANT ALL ON public\.audit_logs TO service_role;/i);

  // 3. Explicit JSON 'null'::jsonb normalization in create RPC
  assert.match(sql, /NULLIF\(p_listing -> 'geography', 'null'::jsonb\)/i);
  assert.match(sql, /NULLIF\(p_listing -> 'metadata', 'null'::jsonb\)/i);

  // 4. Strict moderation action & p_verified validation
  assert.match(sql, /v_clean_action IS DISTINCT FROM 'publish_listing'/i);
  assert.match(sql, /v_clean_action IS DISTINCT FROM 'reject_listing'/i);
  assert.match(sql, /p_verified IS DISTINCT FROM true/i);
  assert.match(sql, /p_verified IS DISTINCT FROM false/i);

  // 5. Trimmed ID enforcement in create & bulk RPCs
  assert.match(sql, /v_clean_id := NULLIF\(trim\(COALESCE\(p_listing ->> 'id', ''\)\), ''\)/i);
  assert.match(sql, /trim\(r\.id\)/i);
});
