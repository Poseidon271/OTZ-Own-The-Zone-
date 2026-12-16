import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { register } from "node:module";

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
    return { shortCircuit: true, url: "mock:nextServer" };
  }
  if (specifier.startsWith("@/")) {
    let target = path.join(root, "src", specifier.slice(2));
    if (!target.endsWith(".js") && !target.endsWith(".mjs") && !target.endsWith(".json")) target += ".js";
    specifier = pathToFileURL(target).href;
  }
  if (specifier.endsWith("/supabaseServer.js") || specifier.endsWith("/supabaseServer")) {
    return { shortCircuit: true, url: "mock:supabaseServer" };
  }
  if (specifier.endsWith("/serverAuth.js") || specifier.endsWith("/serverAuth")) {
    return { shortCircuit: true, url: "mock:serverAuth" };
  }
  if (specifier.endsWith("/rateLimit.js") || specifier.endsWith("/rateLimit")) {
    return { shortCircuit: true, url: "mock:rateLimit" };
  }
  if (specifier.endsWith("/listingsRepository.js") || specifier.endsWith("/listingsRepository")) {
    return { shortCircuit: true, url: "mock:listingsRepository" };
  }
  if (specifier.endsWith("/db.js") || specifier.endsWith("/lib/db")) {
    return { shortCircuit: true, url: "mock:db" };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === "mock:nextServer") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export const NextResponse = {
          json(body, init = {}) {
            return {
              status: init.status || 200,
              headers: new Map(),
              async json() { return body; },
            };
          },
        };
      \`,
    };
  }
  if (url === "mock:supabaseServer") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export const isServerSupabaseConfigured = () => globalThis.__MOCK_SB_CONFIGURED__ ?? true;
        export const getSupabaseServer = () => globalThis.__MOCK_CART_SUPABASE__;
      \`,
    };
  }
  if (url === "mock:serverAuth") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export const enforceCsrf = (req) => globalThis.__MOCK_CSRF__(req);
        export const getSessionUser = async (req) => globalThis.__MOCK_SESSION_USER__(req);
        export const isAccountRestricted = (u, p) => Boolean(u?.restricted || p?.metadata?.account_state === "suspended");
        export const isAdminOrOps = (u) => Boolean(u && (u.role === "admin" || u.role === "ops"));
      \`,
    };
  }
  if (url === "mock:rateLimit") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export const enforceRateLimit = (req, opts) =>
          globalThis.__MOCK_RATE_LIMIT__ ? globalThis.__MOCK_RATE_LIMIT__(req, opts) : null;
      \`,
    };
  }
  if (url === "mock:listingsRepository") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export class ListingsUnavailableError extends Error {}
        export const getHostListingIds = async (user) => globalThis.__MOCK_HOST_LISTING_IDS__(user);
        export const getListingSummaryForEnquiry = async (id) => globalThis.__MOCK_LISTING_SUMMARY__(id);
        export const getListingById = async (id) => {
          const s = await globalThis.__MOCK_LISTING_SUMMARY__(id);
          return s && s.state === "published" ? s : null;
        };
        export const getListingForCartValidation = async (id) => {
          if (globalThis.__MOCK_CART_LISTING__) return globalThis.__MOCK_CART_LISTING__(id);
          const s = await globalThis.__MOCK_LISTING_SUMMARY__(id);
          return s ? { raw_price: 0, pricing_packages: [], metadata_rate_status: "", ...s } : null;
        };
      \`,
    };
  }
  if (url === "mock:db") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export const db = {
          get: (t, pred) => globalThis.__MOCK_FILEDB__?.get(t, pred) ?? [],
          find: (t, col, val) => globalThis.__MOCK_FILEDB__?.find(t, col, val) ?? null,
          insert: (_t, row) => ({ id: "enq-local-1", ...row }),
        };
      \`,
    };
  }
  if (url.endsWith(".json")) {
    const fs = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const raw = fs.readFileSync(fileURLToPath(url), "utf8");
    return { shortCircuit: true, format: "module", source: "export default " + raw + ";" };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript,${encodeURIComponent(loaderHookSource)}`);

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

const cartRows = [];
const enquiryRows = [];
let savedListingsTouched = false;
let forceDbError = false;
let simulateConcurrentPatchDelete = false;
let currentMockUser = { id: USER_A, role: "brand", restricted: false };
let mockCsrfError = null;
const mockListingSummaries = {
  "AD-001": { id: "AD-001", title: "Published Billboard", state: "published" },
  "lst-123": { id: "lst-123", title: "Published Digital Screen", state: "published" },
  "AD-DRAFT": { id: "AD-DRAFT", title: "Draft Billboard", state: "submitted" },
};
function getMockListingSummary(id) {
  return mockListingSummaries[id] || null;
}
const mockHostListingMap = {
  "host-1": ["AD-001", "lst-host-1"],
  "host-2": ["AD-0010", "AD-002"],
};
globalThis.__MOCK_HOST_LISTING_IDS__ = async (user) => mockHostListingMap[user?.id] || [];
globalThis.__MOCK_LISTING_SUMMARY__ = getMockListingSummary;
globalThis.__MOCK_SB_CONFIGURED__ = true;
globalThis.__MOCK_RATE_LIMIT__ = null;

function makeMockSupabase() {
  return {
    from(table) {
      if (table === "saved_listings") {
        savedListingsTouched = true;
        throw new Error("saved_listings must never be accessed by /api/cart");
      }
      if (table === "enquiries") {
        const enqState = { filters: [], orExpr: null, rangeFrom: 0, rangeTo: 499, limitVal: 500 };
        const applyEnqFilters = (rows) => {
          let filtered = [...rows];
          for (const f of enqState.filters) {
            if (f.op === "eq") {
              filtered = filtered.filter((r) => r[f.col] === f.val);
            } else if (f.op === "in") {
              filtered = filtered.filter((r) => f.vals.includes(r[f.col]));
            }
          }
          if (enqState.orExpr) {
            const clauses = enqState.orExpr.split(",").map((c) => c.trim());
            filtered = filtered.filter((r) =>
              clauses.some((clause) => {
                const eqIdx = clause.indexOf(".eq.");
                if (eqIdx === -1) return false;
                const col = clause.slice(0, eqIdx);
                const val = clause.slice(eqIdx + 4);
                return String(r[col] ?? "").toLowerCase() === val.toLowerCase();
              })
            );
          }
          return filtered.slice(enqState.rangeFrom, Math.min(enqState.rangeTo + 1, enqState.rangeFrom + enqState.limitVal));
        };
        const enqBuilder = {
          select() { return enqBuilder; },
          eq(col, val) { enqState.filters.push({ op: "eq", col, val }); return enqBuilder; },
          in(col, vals) { enqState.filters.push({ op: "in", col, vals }); return enqBuilder; },
          or(expr) { enqState.orExpr = expr; return enqBuilder; },
          order() { return enqBuilder; },
          limit(n) { enqState.limitVal = n; enqState.rangeFrom = 0; enqState.rangeTo = n - 1; return enqBuilder; },
          range(from, to) { enqState.rangeFrom = from; enqState.rangeTo = to; return enqBuilder; },
          insert(rows) {
            return {
              select() {
                if (forceDbError) {
                  return Promise.resolve({ data: null, error: { message: "Simulated DB failure" } });
                }
                const inserted = rows.map((r) => ({
                  id: crypto.randomUUID(),
                  created_at: new Date().toISOString(),
                  ...r,
                }));
                enquiryRows.push(...inserted);
                return Promise.resolve({ data: inserted, error: null });
              },
            };
          },
          then(resolve) {
            if (forceDbError) {
              return resolve({ data: null, error: { message: "Simulated DB failure" } });
            }
            return resolve({ data: applyEnqFilters(enquiryRows), error: null });
          },
        };
        return enqBuilder;
      }
      if (table !== "cart_items") {
        throw new Error(`Unexpected table: ${table}`);
      }
      const state = { filters: [], op: "select", updatePayload: null, upsertInserted: null };
      const applyFilters = (rows) =>
        rows.filter((r) => state.filters.every((f) => r[f.col] === f.val));

      const builder = {
        select() {
          if (state.op === "upsert") {
            return Promise.resolve({ data: state.upsertInserted, error: null });
          }
          if (state.op === "update") {
            if (simulateConcurrentPatchDelete) {
              return Promise.resolve({ data: [], error: null });
            }
            const matched = applyFilters(cartRows);
            for (const r of matched) {
              Object.assign(r, state.updatePayload, { updated_at: new Date().toISOString() });
            }
            return Promise.resolve({ data: matched.map((r) => ({ id: r.id })), error: null });
          }
          return builder;
        },
        eq(col, val) {
          state.filters.push({ col, val });
          return builder;
        },
        order() {
          return builder;
        },
        limit(n) {
          const matched = applyFilters(cartRows).slice(0, n);
          return Promise.resolve({ data: matched, error: null });
        },
        upsert(rows, opts = {}) {
          state.op = "upsert";
          const inserted = [];
          for (const row of rows) {
            const exists = cartRows.find(
              (r) =>
                r.user_id === row.user_id &&
                r.listing_id === row.listing_id &&
                r.specs === row.specs
            );
            if (exists) {
              if (!opts.ignoreDuplicates) {
                Object.assign(exists, row, { updated_at: new Date().toISOString() });
                inserted.push(exists);
              }
            } else {
              const created = {
                id: crypto.randomUUID(),
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                ...row,
              };
              cartRows.push(created);
              inserted.push(created);
            }
          }
          state.upsertInserted = inserted;
          return builder;
        },
        update(payload) {
          state.op = "update";
          state.updatePayload = payload;
          return builder;
        },
        delete() {
          state.op = "delete";
          return builder;
        },
        then(resolve, reject) {
          try {
            if (state.op === "select") {
              resolve({ data: applyFilters(cartRows), error: null });
            } else if (state.op === "update") {
              const matched = applyFilters(cartRows);
              for (const r of matched) {
                Object.assign(r, state.updatePayload, { updated_at: new Date().toISOString() });
              }
              resolve({ data: matched, error: null });
            } else if (state.op === "delete") {
              for (let i = cartRows.length - 1; i >= 0; i--) {
                if (state.filters.every((f) => cartRows[i][f.col] === f.val)) {
                  cartRows.splice(i, 1);
                }
              }
              resolve({ error: null });
            }
          } catch (e) {
            reject(e);
          }
        },
      };
      return builder;
    },
  };
}

globalThis.__MOCK_CART_SUPABASE__ = makeMockSupabase();
globalThis.__MOCK_CSRF__ = () => mockCsrfError;
globalThis.__MOCK_SESSION_USER__ = async () => currentMockUser;

const { GET, POST, PATCH, DELETE } = await import("../src/app/api/cart/route.js");
const { GET: GET_ENQUIRY, POST: POST_ENQUIRY } = await import("../src/app/api/enquiry/route.js");

function makeReq(url, method = "GET", body = undefined) {
  const raw = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  return new Request(url, {
    method,
    headers: {
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(raw, "utf8")),
    },
    ...(method !== "GET" ? { body: raw } : {}),
  });
}

test("1. /api/cart enforces authentication, CSRF, restricted accounts, and never touches saved_listings", async () => {
  cartRows.length = 0;
  savedListingsTouched = false;

  currentMockUser = null;
  const unauthRes = await GET(makeReq("http://localhost:3000/api/cart"));
  assert.equal(unauthRes.status, 401);

  currentMockUser = { id: USER_A, role: "brand", restricted: true };
  const restrictedRes = await GET(makeReq("http://localhost:3000/api/cart"));
  assert.equal(restrictedRes.status, 403);

  currentMockUser = { id: USER_A, role: "brand", restricted: false };
  mockCsrfError = { status: 403, async json() { return { error: "CSRF" }; } };
  const csrfRes = await POST(makeReq("http://localhost:3000/api/cart", "POST", { listing_id: "np-1" }));
  assert.equal(csrfRes.status, 403);
  mockCsrfError = null;
  assert.equal(savedListingsTouched, false);
});

test("2. /api/cart supports np-*, AD-*, lst-* IDs, ignores client user_id, and preserves server selections on duplicate POST", async () => {
  cartRows.length = 0;
  currentMockUser = { id: USER_A, role: "brand", restricted: false };

  // Client attempts to spoof user_id = USER_B -> must be ignored
  const add1 = await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      user_id: USER_B,
      listing_id: "news-times-of-india",
      specs: "Front Page",
      duration: 3,
      listing_data: { title: "Times of India", price: 150000, image: "https://cdn.example.com/toi.jpg" },
    })
  );
  assert.equal(add1.status, 200);
  const body1 = await add1.json();
  assert.equal(body1.addedCount, 1);
  assert.equal(body1.items.length, 1);
  assert.equal(body1.items[0].id, "news-times-of-india");
  assert.equal(body1.items[0].duration, 3);
  assert.ok(UUID_REGEX.test(body1.items[0].cart_item_id));
  assert.equal(cartRows[0].user_id, USER_A);

  // Duplicate POST with duration=1 must preserve existing server duration=3
  const dup = await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      listing_id: "news-times-of-india",
      specs: "Front Page",
      duration: 1,
    })
  );
  assert.equal(dup.status, 200);
  const dupBody = await dup.json();
  assert.equal(dupBody.addedCount, 0);
  assert.equal(dupBody.items[0].duration, 3);
});

test("3. Multiple placement variants of the same listing are independently editable and removable", async () => {
  cartRows.length = 0;
  currentMockUser = { id: USER_A, role: "brand", restricted: false };

  await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      items: [
        { listing_id: "AD-001", specs: "Full Page", duration: 1 },
        { listing_id: "AD-001", specs: "Half Page", duration: 2 },
      ],
    })
  );

  // Ambiguous PATCH without specs when 2 variants exist -> 400
  const ambigPatch = await PATCH(
    makeReq("http://localhost:3000/api/cart", "PATCH", {
      listing_id: "AD-001",
      duration: 5,
    })
  );
  assert.equal(ambigPatch.status, 400);

  // Targeted PATCH with specs -> updates only Half Page
  const okPatch = await PATCH(
    makeReq("http://localhost:3000/api/cart", "PATCH", {
      listing_id: "AD-001",
      specs: "Half Page",
      duration: 6,
    })
  );
  assert.equal(okPatch.status, 200);
  const patched = (await okPatch.json()).items;
  assert.equal(patched.find((i) => i.specs === "Full Page").duration, 1);
  assert.equal(patched.find((i) => i.specs === "Half Page").duration, 6);

  // Targeted DELETE with specs -> removes only Full Page
  const delRes = await DELETE(
    makeReq("http://localhost:3000/api/cart?listing_id=AD-001&specs=Full%20Page", "DELETE")
  );
  assert.equal(delRes.status, 200);
  const remaining = (await delRes.json()).items;
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].specs, "Half Page");
});

test("4. Cross-user isolation: User B cannot read, update, or delete User A's cart items", async () => {
  cartRows.length = 0;
  currentMockUser = { id: USER_A, role: "brand", restricted: false };
  const addA = await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      listing_id: "lst-123",
      specs: "Digital Billboard",
      duration: 2,
    })
  );
  const rowAId = (await addA.json()).items[0].cart_item_id;

  currentMockUser = { id: USER_B, role: "brand", restricted: false };
  const getB = await (await GET(makeReq("http://localhost:3000/api/cart"))).json();
  assert.equal(getB.items.length, 0);

  const patchB = await PATCH(
    makeReq("http://localhost:3000/api/cart", "PATCH", { id: rowAId, duration: 4 })
  );
  assert.equal(patchB.status, 404);

  await DELETE(makeReq(`http://localhost:3000/api/cart?id=${rowAId}`, "DELETE"));
  assert.equal(cartRows.length, 1);
  assert.equal(cartRows[0].user_id, USER_A);
});

test("5. Validation rejects malformed JSON, object-coerced IDs, non-positive durations, >50 bulk, and >200 total", async () => {
  cartRows.length = 0;
  currentMockUser = { id: USER_A, role: "brand", restricted: false };

  assert.equal((await POST(makeReq("http://localhost:3000/api/cart", "POST", "{bad-json"))).status, 400);
  assert.equal(
    (await POST(makeReq("http://localhost:3000/api/cart", "POST", { listing_id: { bad: true } }))).status,
    400
  );
  assert.equal(
    (await POST(makeReq("http://localhost:3000/api/cart", "POST", { listing_id: "mag-1", duration: 0 }))).status,
    400
  );

  // >50 bulk rejected
  const over50 = Array.from({ length: 51 }, (_, i) => ({
    listing_id: "mag-india-today",
    specs: `Print-${i}`,
  }));
  assert.equal(
    (await POST(makeReq("http://localhost:3000/api/cart", "POST", { items: over50 }))).status,
    400
  );

  // 200 items allowed in 4 chunks of 50; 201st rejected
  for (let c = 0; c < 4; c++) {
    const chunk = Array.from({ length: 50 }, (_, i) => ({
      listing_id: "mag-india-today",
      specs: `Print-${c * 50 + i}`,
    }));
    assert.equal(
      (await POST(makeReq("http://localhost:3000/api/cart", "POST", { items: chunk }))).status,
      200
    );
  }
  assert.equal(
    (await POST(makeReq("http://localhost:3000/api/cart", "POST", { listing_id: "mag-india-today", specs: "Print-201" }))).status,
    400
  );
});

test("6. BagContext, BagDrawer, and AuthContext implement serialized queue, chunked merge, account isolation, and non-destructive preview", () => {
  const bagCtxSrc = fs.readFileSync(path.join(root, "src/context/BagContext.js"), "utf8");
  const drawerSrc = fs.readFileSync(path.join(root, "src/components/BagDrawer.jsx"), "utf8");
  const authCtxSrc = fs.readFileSync(path.join(root, "src/context/AuthContext.js"), "utf8");

  assert.ok(bagCtxSrc.includes("mutationQueueRef"), "BagContext must serialize mutations via queue");
  assert.ok(bagCtxSrc.includes("MIGRATION_CHUNK_SIZE = 50"), "BagContext must chunk guest migration at 50");
  assert.ok(bagCtxSrc.includes("MAX_CART_ITEMS = 200"), "BagContext must enforce 200-item cap");
  assert.ok(bagCtxSrc.includes("reconcileServerCart"), "BagContext must reconcile on uncertain failures");
  assert.ok(!bagCtxSrc.includes("/api/saved-listings"), "BagContext must not write active cart to saved_listings");

  assert.ok(!drawerSrc.includes("Quote Requested!"), "BagDrawer must not display fake Quote Requested confirmation");
  assert.ok(!drawerSrc.includes("clearBag()"), "BagDrawer preview close must not clear cart");
  assert.ok(drawerSrc.includes("item.cart_item_id ||"), "BagDrawer must key by cart_item_id with composite fallback");
  assert.ok(drawerSrc.includes("window.print()"), "BagDrawer must preserve print estimate");

  assert.ok(authCtxSrc.includes('localStorage.removeItem("otz_guest_cart")'), "Logout must clear guest cart storage");
});

test("7. Empty specs identity preserved across GET and duplicate POST without creating duplicates", async () => {
  cartRows.length = 0;
  currentMockUser = { id: USER_A, role: "brand", restricted: false };

  // 1. Add item with empty specs
  const firstPost = await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      listing_id: "news-times-of-india",
      specs: "",
      duration: 2,
      listing_data: { title: "Times of India", price: 50000 },
    })
  );
  assert.equal(firstPost.status, 200);
  const firstBody = await firstPost.json();
  assert.equal(firstBody.addedCount, 1);
  assert.equal(firstBody.items[0].specs, "");
  assert.equal(firstBody.items[0].display_specs, "Standard Placement");

  // 2. GET returns canonical empty specs (not "Standard Placement")
  const getRes = await GET(makeReq("http://localhost:3000/api/cart"));
  assert.equal(getRes.status, 200);
  const getBody = await getRes.json();
  assert.equal(getBody.items.length, 1);
  assert.equal(getBody.items[0].specs, "");
  assert.equal(getBody.items[0].display_specs, "Standard Placement");

  // 3. Re-POSTing the fetched item must match (user_id, listing_id, "") and create 0 duplicates
  const rePost = await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      items: getBody.items,
    })
  );
  assert.equal(rePost.status, 200);
  const reBody = await rePost.json();
  assert.equal(reBody.addedCount, 0);
  assert.equal(reBody.items.length, 1);
  assert.equal(cartRows.length, 1);
});

test("8. /cart enquiry includes duration, calculates spend as price x duration, and /api/enquiry validates static catalogs & ID lists", async () => {
  const cartPageSrc = fs.readFileSync(path.join(root, "src/app/cart/page.jsx"), "utf8");
  assert.ok(cartPageSrc.includes("item.price * getItemDuration(item)"), "/cart must calculate spend as price x duration");
  assert.ok(cartPageSrc.includes("Duration: ${dur}"), "/cart enquiry message must include duration per item");
  assert.ok(cartPageSrc.includes("if (!res.ok || data?.success === false)") && cartPageSrc.includes("clearBag()"), "/cart must only clear cart after enquiry succeeds");
  assert.ok(cartPageSrc.includes("Array.from(new Set(bag.map((i) => i.id)))"), "/cart must deduplicate referenced_listing_id");

  enquiryRows.length = 0;
  forceDbError = false;
  currentMockUser = { id: USER_A, role: "brand", email: "brand@otz.test", restricted: false };

  // Valid IDs from every supported static catalog family + published operational AD-001
  const okEnq = await POST_ENQUIRY(
    makeReq("http://localhost:3000/api/enquiry", "POST", {
      type: "marketplace_cart",
      source: "marketplace_cart",
      referenced_listing_id: "mkt-news-times-of-india, news-times-of-india, mag-india-today, AD-001",
      listing_title: "4 Print Media Opportunities",
      message: "1. Times - Duration: 3 Months - Est. Spend: ₹3,00,000",
      budget_band: "₹3,00,000",
      timeline: "Immediate",
      name: "Brand Buyer",
      email: "brand@otz.test",
      phone: "9876543210",
      company: "Brand Co",
    })
  );
  assert.equal(okEnq.status, 200);
  const okEnqBody = await okEnq.json();
  assert.equal(okEnqBody.success, true);
  assert.ok(UUID_REGEX.test(okEnqBody.enquiryId));
  assert.equal(enquiryRows.length, 1);
  assert.equal(
    enquiryRows[0].referenced_listing_id,
    "mkt-news-times-of-india, news-times-of-india, mag-india-today, AD-001"
  );

  // Nonexistent IDs with valid static prefixes must be rejected (404) and NOT inserted
  for (const fakeId of ["np-this-does-not-exist", "news-fake-id", "mag-fake-id", "mkt-fake-id"]) {
    const beforeCount = enquiryRows.length;
    const fakeRes = await POST_ENQUIRY(
      makeReq("http://localhost:3000/api/enquiry", "POST", {
        type: "marketplace_cart",
        source: "marketplace_cart",
        referenced_listing_id: `news-times-of-india, ${fakeId}`,
        message: "Fake ID test",
      })
    );
    assert.equal(fakeRes.status, 404, `Expected 404 for fake static ID ${fakeId}`);
    assert.equal(enquiryRows.length, beforeCount, "Must not insert enquiry when any ID is invalid");
  }

  // Empty tokens, malformed comma lists, and duplicate IDs must be rejected (400)
  for (const badList of [
    "news-times-of-india, ",
    ", mag-india-today",
    "news-times-of-india,,mag-india-today",
    "news-times-of-india, news-times-of-india",
  ]) {
    const beforeCount = enquiryRows.length;
    const badRes = await POST_ENQUIRY(
      makeReq("http://localhost:3000/api/enquiry", "POST", {
        type: "marketplace_cart",
        source: "marketplace_cart",
        referenced_listing_id: badList,
        message: "Malformed list test",
      })
    );
    assert.equal(badRes.status, 400, `Expected 400 for malformed list: ${badList}`);
    assert.equal(enquiryRows.length, beforeCount);
  }

  // >200 enquiry IDs must be rejected (400) without truncation
  const over200Ids = Array.from({ length: 201 }, (_, i) => `AD-BULK-${i + 1}`).join(", ");
  const overRes = await POST_ENQUIRY(
    makeReq("http://localhost:3000/api/enquiry", "POST", {
      type: "marketplace_cart",
      source: "marketplace_cart",
      referenced_listing_id: over200Ids,
      message: "Over 200 IDs",
    })
  );
  assert.equal(overRes.status, 400);

  // Unpublished operational listing in cart enquiry is rejected (400) and not inserted
  const beforeDraft = enquiryRows.length;
  const draftEnq = await POST_ENQUIRY(
    makeReq("http://localhost:3000/api/enquiry", "POST", {
      type: "marketplace_cart",
      source: "marketplace_cart",
      referenced_listing_id: "news-times-of-india, AD-DRAFT",
      message: "Draft enquiry",
    })
  );
  assert.equal(draftEnq.status, 400);
  assert.equal(enquiryRows.length, beforeDraft);

  // Database failure during enquiry insert returns 500 (never false success)
  forceDbError = true;
  const dbFailEnq = await POST_ENQUIRY(
    makeReq("http://localhost:3000/api/enquiry", "POST", {
      type: "marketplace_cart",
      source: "marketplace_cart",
      referenced_listing_id: "news-times-of-india",
      message: "Fail DB",
    })
  );
  assert.equal(dbFailEnq.status, 500);
  forceDbError = false;
});

test("9. /api/cart rejects oversized payloads (>256KB) and malformed DELETE/PATCH UUIDs", async () => {
  currentMockUser = { id: USER_A, role: "brand", restricted: false };
  const huge = "x".repeat(270 * 1024);
  const bigRes = await POST(makeReq("http://localhost:3000/api/cart", "POST", { listing_id: "np-1", specs: huge }));
  assert.equal(bigRes.status, 413);

  const badDel = await DELETE(makeReq("http://localhost:3000/api/cart?id=not-a-uuid", "DELETE"));
  assert.equal(badDel.status, 400);

  const badPatch = await PATCH(makeReq("http://localhost:3000/api/cart", "PATCH", { id: "not-a-uuid", duration: 2 }));
  assert.equal(badPatch.status, 400);
});

test("10. BagContext uses replaceBagState consistently so bagRef.current never diverges from React state", () => {
  const bagCtxSrc = fs.readFileSync(path.join(root, "src/context/BagContext.js"), "utf8");
  const setBagMatches = bagCtxSrc.match(/\bsetBag\s*\(/g) || [];
  assert.equal(setBagMatches.length, 1, "setBag must only be called inside replaceBagState");
  assert.ok(bagCtxSrc.includes("replaceBagState([])"), "clearBag/logout/switch must use replaceBagState([])");
  assert.ok(bagCtxSrc.includes('params.set("all_variants", "true")'), "BagContext removeFromBag without specs must opt into all_variants=true");
});

test("11. /api/cart rejects oversized/control-char IDs, conflicting bulk duplicates, ambiguous PATCH/DELETE, and supports explicit all_variants=true", async () => {
  cartRows.length = 0;
  currentMockUser = { id: USER_A, role: "brand", restricted: false };

  // Oversized (>160) & control-character listing_ids rejected without silent truncation across POST, PATCH, DELETE
  const longId = "AD-" + "1".repeat(165);
  assert.equal((await POST(makeReq("http://localhost:3000/api/cart", "POST", { listing_id: longId }))).status, 400);
  assert.equal((await POST(makeReq("http://localhost:3000/api/cart", "POST", { listing_id: "AD-001\nBAD" }))).status, 400);
  assert.equal((await PATCH(makeReq("http://localhost:3000/api/cart", "PATCH", { listing_id: longId, specs: "", duration: 2 }))).status, 400);
  assert.equal((await DELETE(makeReq(`http://localhost:3000/api/cart?listing_id=${encodeURIComponent(longId)}&specs=`, "DELETE"))).status, 400);
  assert.equal((await DELETE(makeReq(`http://localhost:3000/api/cart?listing_id=${encodeURIComponent("AD-001\u0007")}&specs=`, "DELETE"))).status, 400);

  // Conflicting duplicates in same bulk POST -> 400 without partial insert
  const conflictBulk = await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      items: [
        { listing_id: "news-times-of-india", specs: "Front Page", duration: 2 },
        { listing_id: "news-times-of-india", specs: "Front Page", duration: 5 },
      ],
    })
  );
  assert.equal(conflictBulk.status, 400);
  assert.equal(cartRows.length, 0);

  // Identical duplicates in same bulk POST -> idempotent merge with accurate addedCount = 1
  const idemBulk = await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      items: [
        { listing_id: "news-times-of-india", specs: "Front Page", duration: 2 },
        { listing_id: "news-times-of-india", specs: "Front Page", duration: 2 },
      ],
    })
  );
  assert.equal(idemBulk.status, 200);
  assert.equal((await idemBulk.json()).addedCount, 1);

  // Add second variant of same listing
  await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      listing_id: "news-times-of-india",
      specs: "Back Page",
      duration: 4,
    })
  );

  // DELETE without specs and without all_variants=true -> 400 and leaves both variants untouched
  const ambigDel = await DELETE(
    makeReq("http://localhost:3000/api/cart?listing_id=news-times-of-india", "DELETE")
  );
  assert.equal(ambigDel.status, 400);
  assert.equal(cartRows.length, 2);

  // Explicit all_variants=true removes all variants of that listing for current user only
  cartRows.push({
    id: crypto.randomUUID(),
    user_id: USER_B,
    listing_id: "news-times-of-india",
    specs: "Front Page",
    duration: 1,
    listing_data: {},
  });
  const explicitDel = await DELETE(
    makeReq("http://localhost:3000/api/cart?listing_id=news-times-of-india&all_variants=true", "DELETE")
  );
  assert.equal(explicitDel.status, 200);
  assert.equal((await explicitDel.json()).items.length, 0);
  assert.equal(cartRows.length, 1);
  assert.equal(cartRows[0].user_id, USER_B);
});

test("12. GET /api/enquiry supports exact-token multi-listing host inbox, admin filtering, pagination, and brand isolation", async () => {
  enquiryRows.length = 0;
  forceDbError = false;

  enquiryRows.push(
    {
      id: "enq-multi-1",
      type: "marketplace_cart",
      created_at: "2026-12-15T10:00:00Z",
      user_id: USER_A,
      user_email: "brand-a@otz.test",
      referenced_listing_id: "news-times-of-india, AD-001",
      listing_title: "2 Media Opportunities",
      message: "Cart enquiry with AD-001",
    },
    {
      id: "enq-substr-2",
      type: "listing",
      created_at: "2026-12-15T09:00:00Z",
      user_id: USER_B,
      user_email: "brand-b@otz.test",
      referenced_listing_id: "AD-0010",
      listing_title: "AD-0010 Listing",
      message: "Single enquiry for AD-0010",
    },
    {
      id: "enq-malformed-3",
      type: "marketplace_cart",
      created_at: "2026-12-15T08:00:00Z",
      user_id: USER_B,
      user_email: "brand-b@otz.test",
      referenced_listing_id: " , , ",
      listing_title: "Malformed",
      message: "Malformed tokens",
    }
  );

  // Add >500 filler cart enquiries for another listing to verify pagination does not miss older matching rows
  for (let i = 0; i < 510; i++) {
    enquiryRows.push({
      id: `enq-filler-${i}`,
      type: "marketplace_cart",
      created_at: "2026-12-15T07:00:00Z",
      user_id: USER_B,
      user_email: "brand-b@otz.test",
      referenced_listing_id: "AD-999",
      listing_title: "Filler",
      message: "Filler",
    });
  }
  enquiryRows.push({
    id: "enq-page2-host1",
    type: "marketplace_cart",
    created_at: "2026-12-15T06:00:00Z",
    user_id: USER_A,
    user_email: "brand-a@otz.test",
    referenced_listing_id: "mag-india-today, lst-host-1",
    listing_title: "Page 2 Cart Enquiry",
    message: "Should be found across page boundary",
  });

  // 1. Host 1 (owns AD-001, lst-host-1) sees multi-listing enq-multi-1 and page-2 enq-page2-host1, NOT AD-0010 or malformed
  currentMockUser = { id: "host-1", role: "host", email: "host1@otz.test" };
  const host1Res = await GET_ENQUIRY(makeReq("http://localhost:3000/api/enquiry"));
  assert.equal(host1Res.status, 200);
  const host1Ids = (await host1Res.json()).enquiries.map((e) => e.id);
  assert.deepEqual(host1Ids, ["enq-multi-1", "enq-page2-host1"]);

  // 2. Host 2 (owns AD-0010, AD-002) sees ONLY enq-substr-2, NOT enq-multi-1
  currentMockUser = { id: "host-2", role: "host", email: "host2@otz.test" };
  const host2Res = await GET_ENQUIRY(makeReq("http://localhost:3000/api/enquiry"));
  assert.equal(host2Res.status, 200);
  const host2Ids = (await host2Res.json()).enquiries.map((e) => e.id);
  assert.deepEqual(host2Ids, ["enq-substr-2"]);

  // 3. Admin listingId filter finds multi-listing enquiry by exact token without substring match
  currentMockUser = { id: "admin-1", role: "admin", email: "admin@otz.test" };
  const adminFilterRes = await GET_ENQUIRY(makeReq("http://localhost:3000/api/enquiry?listingId=AD-001"));
  assert.equal(adminFilterRes.status, 200);
  const adminFilterIds = (await adminFilterRes.json()).enquiries.map((e) => e.id);
  assert.deepEqual(adminFilterIds, ["enq-multi-1"]);

  // 4. Brand A only sees Brand A's enquiries, never Brand B's
  currentMockUser = { id: USER_A, role: "brand", email: "brand-a@otz.test" };
  const brandARes = await GET_ENQUIRY(makeReq("http://localhost:3000/api/enquiry"));
  assert.equal(brandARes.status, 200);
  const brandAEnq = (await brandARes.json()).enquiries;
  assert.ok(brandAEnq.every((e) => e.user_email === "brand-a@otz.test"));
  assert.equal(brandAEnq.some((e) => e.id === "enq-substr-2"), false);
});

test("13. POST /api/cart enforces streaming byte limit even with misleading Content-Length", async () => {
  currentMockUser = { id: USER_A, role: "brand", restricted: false };
  const huge = "x".repeat(270 * 1024);
  const bodyStr = JSON.stringify({ listing_id: "news-times-of-india", specs: huge });
  const spoofedReq = new Request("http://localhost:3000/api/cart", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "content-length": "10",
    },
    body: bodyStr,
  });
  const res = await POST(spoofedReq);
  assert.equal(res.status, 413);
});

test("14. POST /api/cart validates listing IDs against trusted static catalogs & published operational listings", async () => {
  cartRows.length = 0;
  currentMockUser = { id: USER_A, role: "brand", restricted: false };

  // Valid static catalog entries & published operational listing accepted
  const okRes = await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      items: [
        { listing_id: "news-times-of-india", specs: "Front Page", duration: 1 },
        { listing_id: "mag-india-today", specs: "Full Page", duration: 2 },
        { listing_id: "mkt-news-times-of-india", specs: "Jacket", duration: 1 },
        { listing_id: "AD-001", specs: "Billboard", duration: 1 },
      ],
    })
  );
  assert.equal(okRes.status, 200);
  assert.equal((await okRes.json()).addedCount, 4);

  // Fabricated static-prefix & unknown IDs rejected (404) without inserting
  for (const fakeId of ["np-this-does-not-exist", "news-fake-id", "mag-fake-id", "mkt-fake-id", "AD-UNKNOWN"]) {
    const before = cartRows.length;
    const res = await POST(
      makeReq("http://localhost:3000/api/cart", "POST", { listing_id: fakeId, specs: "Print" })
    );
    assert.equal(res.status, 404, `Expected 404 for fabricated ID ${fakeId}`);
    assert.equal(cartRows.length, before);
  }

  // Existing non-published operational listing (state: "submitted") is accepted with unconfirmed status
  const draftRes = await POST(
    makeReq("http://localhost:3000/api/cart", "POST", { listing_id: "AD-DRAFT", specs: "Print" })
  );
  assert.equal(draftRes.status, 200);
  const draftBody = await draftRes.json();
  const draftItem = draftBody.items.find((i) => i.id === "AD-DRAFT");
  assert.equal(draftItem.rateCardStatus, "pending_review");
  assert.equal(draftItem.rateConfirmed, false);
  assert.equal(draftItem.price, 0);
});

test("15. PATCH /api/cart returns 404 if row is concurrently deleted between lookup and update", async () => {
  cartRows.length = 0;
  currentMockUser = { id: USER_A, role: "brand", restricted: false };

  const addRes = await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      listing_id: "news-times-of-india",
      specs: "Front Page",
      duration: 1,
    })
  );
  const rowId = (await addRes.json()).items[0].cart_item_id;

  simulateConcurrentPatchDelete = true;
  try {
    const patchRes = await PATCH(
      makeReq("http://localhost:3000/api/cart", "PATCH", { id: rowId, duration: 5 })
    );
    assert.equal(patchRes.status, 404);
  } finally {
    simulateConcurrentPatchDelete = false;
  }
});

test("16. GET /api/enquiry enforces read rate limiting and resolves multi-listing & single-listing FileDb display titles", async () => {
  // 1. Read rate limit returns 429
  currentMockUser = { id: "host-1", role: "host", email: "host1@otz.test" };
  globalThis.__MOCK_RATE_LIMIT__ = function mockRateLimit(_req, opts) {
    if (opts?.keyPrefix === "enquiry:get") {
      return new Response(JSON.stringify({ error: "Too many requests" }), { status: 429 });
    }
    return null;
  };
  const rlRes = await GET_ENQUIRY(makeReq("http://localhost:3000/api/enquiry"));
  assert.equal(rlRes.status, 429);
  globalThis.__MOCK_RATE_LIMIT__ = null;

  // 2. FileDb fallback resolves multi-listing and single-listing titles without passing comma-separated IDs to single-ID lookup
  const lookedUpIds = [];
  globalThis.__MOCK_SB_CONFIGURED__ = false;
  globalThis.__MOCK_FILEDB__ = {
    get: (table, pred) => {
      if (table !== "enquiries") return [];
      const rows = [
        {
          id: "local-multi-1",
          type: "marketplace_cart",
          created_at: "2026-12-15T10:00:00Z",
          account_id: "acc-1",
          user_id: USER_A,
          user_email: "brand-a@otz.test",
          referenced_listing_id: "news-times-of-india, AD-001",
          listing_title: null,
          message: "Multi enquiry",
        },
        {
          id: "local-single-2",
          type: "listing",
          created_at: "2026-12-15T09:00:00Z",
          account_id: "acc-1",
          user_id: USER_A,
          user_email: "brand-a@otz.test",
          referenced_listing_id: "AD-001",
          listing_title: null,
          message: "Single enquiry",
        },
      ];
      return pred ? rows.filter(pred) : rows;
    },
    find: (table, _col, val) => {
      if (table === "listings") {
        lookedUpIds.push(val);
        if (val === "AD-001") return { id: "AD-001", title: "Published Billboard" };
      }
      return null;
    },
  };

  try {
    currentMockUser = { id: "admin-1", role: "admin", email: "admin@otz.test" };
    const adminLocalRes = await GET_ENQUIRY(makeReq("http://localhost:3000/api/enquiry"));
    assert.equal(adminLocalRes.status, 200);
    const list = (await adminLocalRes.json()).enquiries;
    assert.equal(list.length, 2);
    assert.equal(list[0].referenced_listing_id, "news-times-of-india, AD-001");
    assert.ok(list[0].listingTitle.includes("+ 1 more"));
    assert.equal(list[1].listingTitle, "Published Billboard");
    assert.ok(!lookedUpIds.includes("news-times-of-india, AD-001"));
  } finally {
    globalThis.__MOCK_SB_CONFIGURED__ = true;
    globalThis.__MOCK_FILEDB__ = null;
  }
});

test("17. POST /api/enquiry rejects non-string contact fields with 400 instead of throwing", async () => {
  currentMockUser = { id: USER_A, role: "brand", email: "brand-a@otz.test" };
  for (const badField of [
    { name: { bad: true } },
    { email: ["brand@otz.test"] },
    { phone: 9876543210 },
    { company: { nested: 1 } },
  ]) {
    const res = await POST_ENQUIRY(
      makeReq("http://localhost:3000/api/enquiry", "POST", {
        type: "listing",
        referenced_listing_id: "news-times-of-india",
        message: "Valid message",
        ...badField,
      })
    );
    assert.equal(res.status, 400, `Expected 400 for malformed field ${JSON.stringify(badField)}`);
  }
});

test("18. Universal Add to Cart: shared MarketplaceAddToCartButton, unconfirmed/status listings, future DB categories, and cart status labels", async () => {
  const sharedBtnSrc = fs.readFileSync(path.join(root, "src/components/marketplace/MarketplaceAddToCartButton.jsx"), "utf8");
  const mktCardSrc = fs.readFileSync(path.join(root, "src/components/marketplace/MarketplaceCard.jsx"), "utf8");
  const drawerSrc = fs.readFileSync(path.join(root, "src/components/marketplace/ListingDetailDrawer.jsx"), "utf8");
  const flipCardSrc = fs.readFileSync(path.join(root, "src/components/marketplace/PublicationCardFlip.jsx"), "utf8");
  const bagDrawerSrc = fs.readFileSync(path.join(root, "src/components/BagDrawer.jsx"), "utf8");
  const cartPageSrc = fs.readFileSync(path.join(root, "src/app/cart/page.jsx"), "utf8");
  const bagCtxSrc = fs.readFileSync(path.join(root, "src/context/BagContext.js"), "utf8");

  // BagContext.addToBag returns deterministic { success, alreadyInCart, error } & preserves rateCardStatus
  assert.ok(bagCtxSrc.includes("alreadyInCart: true"), "addToBag must report alreadyInCart without duplicating");
  assert.ok(bagCtxSrc.includes("return result;"), "addToBag must return async result");
  assert.ok(bagCtxSrc.includes("rateCardStatus"), "BagContext must preserve rateCardStatus");
  assert.ok(bagCtxSrc.includes("rateConfirmed"), "BagContext must preserve rateConfirmed");

  // Shared button implements states & stopPropagation
  assert.ok(sharedBtnSrc.includes("Add to Cart"), "Shared button must render Add to Cart");
  assert.ok(sharedBtnSrc.includes("Adding..."), "Shared button must show Adding... loading state");
  assert.ok(sharedBtnSrc.includes("Added to Cart"), "Shared button must show Added to Cart success state");
  assert.ok(sharedBtnSrc.includes("e.stopPropagation()"), "Shared button must stopPropagation");

  // All 3 marketplace renderers use MarketplaceAddToCartButton without eligibility gates
  assert.ok(mktCardSrc.includes("MarketplaceAddToCartButton"), "MarketplaceCard must use MarketplaceAddToCartButton");
  assert.ok(!mktCardSrc.includes("hasApprovedRates ? (\n            <button"), "MarketplaceCard must not hide Add to Cart behind hasApprovedRates");
  assert.ok(mktCardSrc.includes("Rate & Placement To Be Confirmed"), "MarketplaceCard must provide safe unconfirmed specs fallback");
  assert.ok(flipCardSrc.includes("MarketplaceAddToCartButton"), "PublicationCardFlip must use MarketplaceAddToCartButton");
  assert.ok(!flipCardSrc.includes("{isEligibleForCart &&"), "PublicationCardFlip must not gate Add to Cart on isEligibleForCart");
  assert.ok(drawerSrc.includes("MarketplaceAddToCartButton"), "ListingDetailDrawer must use MarketplaceAddToCartButton");

  // BagDrawer & /cart show unconfirmed rate & pending_review / expired warnings
  assert.ok(bagDrawerSrc.includes("Rate to be confirmed"), "BagDrawer must show Rate to be confirmed");
  assert.ok(bagDrawerSrc.includes("pending_review"), "BagDrawer must warn for pending_review listings");
  assert.ok(bagDrawerSrc.includes("expired"), "BagDrawer must warn for expired listings");
  assert.ok(cartPageSrc.includes("Rate to be confirmed"), "/cart must show Rate to be confirmed");
  assert.ok(cartPageSrc.includes("pending_review"), "/cart must warn for pending_review listings");
  assert.ok(cartPageSrc.includes("expired"), "/cart must warn for expired listings");

  // Behavioral /api/cart POST for on_request, expired, and future published DB category without price fabrication
  cartRows.length = 0;
  currentMockUser = { id: USER_A, role: "brand", restricted: false };
  mockListingSummaries["lst-future-space-1"] = {
    id: "lst-future-space-1",
    title: "Future Category Space",
    state: "pending_review",
  };

  const unconfirmedRes = await POST(
    makeReq("http://localhost:3000/api/cart", "POST", {
      items: [
        {
          listing_id: "mkt-news-economic-times",
          specs: "Rate & Placement To Be Confirmed",
          duration: 1,
          listing_data: {
            title: "The Economic Times",
            price: 0,
            rateCardStatus: "on_request",
            rateConfirmed: false,
          },
        },
        {
          listing_id: "mkt-outdoor-delhi-dnd-unipole",
          specs: "Rate & Placement To Be Confirmed",
          duration: 1,
          listing_data: {
            title: "Delhi-Noida DND Flyway Unipole Cluster",
            price: 0,
            rateCardStatus: "expired",
            rateConfirmed: false,
          },
        },
        {
          listing_id: "lst-future-space-1",
          specs: "Rate & Placement To Be Confirmed",
          duration: 1,
          listing_data: {
            title: "Future Category Space",
            category: "Spaceport Media",
            price: 0,
            rateCardStatus: "pending_review",
            rateConfirmed: false,
          },
        },
      ],
    })
  );
  assert.equal(unconfirmedRes.status, 200);
  const body = await unconfirmedRes.json();
  assert.equal(body.addedCount, 3);
  assert.equal(body.items.every((i) => i.price === 0 && i.rateConfirmed === false), true);
  assert.ok(body.items.some((i) => i.rateCardStatus === "on_request"));
  assert.ok(body.items.some((i) => i.rateCardStatus === "expired"));
  assert.ok(body.items.some((i) => i.rateCardStatus === "pending_review"));
});

test("19. DB listing validation accepts published/pending_review/expired/on_request, rejects fabricated IDs, and enforces server truth", async () => {
  cartRows.length = 0;
  currentMockUser = { id: USER_A, role: "brand", restricted: false };

  const dbFixture = {
    "lst-pub-1": {
      id: "lst-pub-1",
      title: "Authoritative Published Billboard",
      state: "published",
      raw_price: 75000,
      media_type: "Outdoor",
      pricing_packages: [{ option: "Prime Evening Slot", price: 120000 }],
      metadata_rate_status: "",
    },
    "lst-pend-1": {
      id: "lst-pend-1",
      title: "Pending Review Screen",
      state: "pending_review",
      raw_price: 90000,
      media_type: "Digital",
      pricing_packages: [],
      metadata_rate_status: "",
    },
    "lst-exp-1": {
      id: "lst-exp-1",
      title: "Expired Unipole",
      state: "expired",
      raw_price: 60000,
      media_type: "Outdoor",
      pricing_packages: [],
      metadata_rate_status: "",
    },
    "lst-req-1": {
      id: "lst-req-1",
      title: "On Request Transit Zone",
      state: "on_request",
      raw_price: 0,
      media_type: "Airport",
      pricing_packages: [],
      metadata_rate_status: "",
    },
  };

  globalThis.__MOCK_CART_LISTING__ = function mockCartListingLookup(id) {
    return dbFixture[id] || null;
  };
  try {
    // 1. Fabricated DB ID must be rejected with 404
    const fabRes = await POST(
      makeReq("http://localhost:3000/api/cart", "POST", {
        listing_id: "lst-fabricated-nonexistent-999",
        specs: "Rate & Placement To Be Confirmed",
        listing_data: { title: "Spoofed", price: 999, rateCardStatus: "available", rateConfirmed: true },
      })
    );
    assert.equal(fabRes.status, 404);

    // 2. Published, pending_review, expired, on_request all accepted with server truth overriding client tampering
    const multiRes = await POST(
      makeReq("http://localhost:3000/api/cart", "POST", {
        items: [
          {
            listing_id: "lst-pub-1",
            specs: "Standard Placement",
            listing_data: { title: "Tampered", price: 1, rateCardStatus: "expired", rateConfirmed: false },
          },
          {
            listing_id: "lst-pub-1",
            specs: "Prime Evening Slot",
            listing_data: { title: "Tampered Variant", price: 1, rateCardStatus: "on_request", rateConfirmed: false },
          },
          {
            listing_id: "lst-pend-1",
            specs: "Rate & Placement To Be Confirmed",
            listing_data: { title: "Spoofed Published", price: 999999, rateCardStatus: "available", rateConfirmed: true },
          },
          {
            listing_id: "lst-exp-1",
            specs: "Rate & Placement To Be Confirmed",
            listing_data: { title: "Spoofed Active", price: 50000, rateCardStatus: "available", rateConfirmed: true },
          },
          {
            listing_id: "lst-req-1",
            specs: "Rate & Placement To Be Confirmed",
            listing_data: { title: "Spoofed Fixed Price", price: 42000, rateCardStatus: "available", rateConfirmed: true },
          },
          {
            listing_id: "mkt-news-economic-times",
            specs: "Rate & Placement To Be Confirmed",
            listing_data: { title: "Economic Times", price: 123456, rateCardStatus: "available", rateConfirmed: true },
          },
        ],
      })
    );
    assert.equal(multiRes.status, 200);
    const body = await multiRes.json();
    assert.equal(body.addedCount, 6);

    const pubStd = body.items.find((i) => i.id === "lst-pub-1" && i.specs === "Standard Placement");
    const pubVar = body.items.find((i) => i.id === "lst-pub-1" && i.specs === "Prime Evening Slot");
    const pend = body.items.find((i) => i.id === "lst-pend-1");
    const exp = body.items.find((i) => i.id === "lst-exp-1");
    const reqItem = body.items.find((i) => i.id === "lst-req-1");
    const staticReq = body.items.find((i) => i.id === "mkt-news-economic-times");

    assert.equal(pubStd.price, 75000);
    assert.equal(pubStd.rateCardStatus, "available");
    assert.equal(pubStd.rateConfirmed, true);
    assert.equal(pubStd.title, "Authoritative Published Billboard");

    assert.equal(pubVar.price, 120000);
    assert.equal(pubVar.rateConfirmed, true);

    assert.equal(pend.price, 0);
    assert.equal(pend.rateCardStatus, "pending_review");
    assert.equal(pend.rateConfirmed, false);

    assert.equal(exp.price, 0);
    assert.equal(exp.rateCardStatus, "expired");
    assert.equal(exp.rateConfirmed, false);

    assert.equal(reqItem.price, 0);
    assert.equal(reqItem.rateCardStatus, "on_request");
    assert.equal(reqItem.rateConfirmed, false);

    assert.equal(staticReq.price, 0);
    assert.equal(staticReq.rateCardStatus, "on_request");
    assert.equal(staticReq.rateConfirmed, false);

    // 3. Detail-page controls verification
    const newsDetailSrc = fs.readFileSync(path.join(root, "src/app/marketplace/newspaper/[id]/page.jsx"), "utf8");
    const magDetailSrc = fs.readFileSync(path.join(root, "src/app/marketplace/magazine/[id]/page.jsx"), "utf8");
    const listingDetailSrc = fs.readFileSync(path.join(root, "src/app/listings/[id]/ListingClientPage.js"), "utf8");
    assert.ok(newsDetailSrc.includes("MarketplaceAddToCartButton"), "Newspaper detail page must use MarketplaceAddToCartButton");
    assert.ok(magDetailSrc.includes("MarketplaceAddToCartButton"), "Magazine detail page must use MarketplaceAddToCartButton");
    assert.ok(listingDetailSrc.includes("Save Space to Shortlist"), "/listings/[id] intentionally retains shortlist control");
  } finally {
    globalThis.__MOCK_CART_LISTING__ = null;
  }
});

test("21. Cart & marketplace View Details canonical route resolution covers all media types, legacy IDs, and unknown IDs without mutating cart", async () => {
  const { resolveListingDetailHref, resolveCanonicalListingTypeLabel } = await import("../src/lib/listingDetailRoute.js");
  const { resolveListingDetailById } = await import("../src/lib/listingDetailResolver.js");

  // 1. Canonical route hrefs across all supported item types
  assert.equal(
    resolveListingDetailHref({ id: "news-times-of-india", mediaType: "Newspaper" }),
    "/marketplace/newspaper/news-times-of-india"
  );
  assert.equal(
    resolveListingDetailHref({ id: "np-times-of-india", mediaType: "Newspaper" }),
    "/marketplace/newspaper/np-times-of-india"
  );
  assert.equal(
    resolveListingDetailHref({ id: "mag-india-today", mediaType: "Magazine" }),
    "/marketplace/magazine/mag-india-today"
  );
  assert.equal(
    resolveListingDetailHref({ id: "mkt-digital-jiohotstar", mediaType: "Digital & CTV" }),
    "/listings/mkt-digital-jiohotstar"
  );
  assert.equal(
    resolveListingDetailHref({ id: "mkt-outdoor-bandra-sea-link", mediaType: "Outdoor & OOH" }),
    "/listings/mkt-outdoor-bandra-sea-link"
  );
  assert.equal(
    resolveListingDetailHref({ id: "mkt-news-times-of-india", mediaType: "Newspapers" }),
    "/listings/mkt-news-times-of-india"
  );
  assert.equal(
    resolveListingDetailHref({ id: "AD-001", mediaType: "Outdoor" }),
    "/listings/AD-001"
  );
  assert.equal(
    resolveListingDetailHref({ id: "digital-custom-1", mediaType: "Digital" }),
    "/listings/digital-custom-1"
  );
  assert.equal(
    resolveListingDetailHref({ id: "archived-unknown-999", mediaType: "Outdoor" }),
    "/listings/archived-unknown-999"
  );

  // Type labels do not mislabel non-newspapers as Magazine
  assert.equal(resolveCanonicalListingTypeLabel({ id: "mkt-digital-jiohotstar", mediaType: "Digital & CTV" }), "Digital & CTV");
  assert.equal(resolveCanonicalListingTypeLabel({ id: "mkt-outdoor-bandra-sea-link", mediaType: "Outdoor & OOH" }), "Outdoor & OOH");
  assert.equal(resolveCanonicalListingTypeLabel({ id: "news-times-of-india" }), "Newspaper");
  assert.equal(resolveCanonicalListingTypeLabel({ id: "mag-india-today" }), "Magazine");

  // 2. Detail-page resolver resolves newspaper, magazine, digital, outdoor, legacy AD-*, and unknown IDs
  const newsResolved = await resolveListingDetailById("np-times-of-india");
  assert.equal(newsResolved.kind, "redirect");
  assert.equal(newsResolved.href, "/marketplace/newspaper/news-times-of-india");

  const magResolved = await resolveListingDetailById("mag-india-today");
  assert.equal(magResolved.kind, "redirect");
  assert.equal(magResolved.href, "/marketplace/magazine/mag-india-today");

  const digitalResolved = await resolveListingDetailById("mkt-digital-jiohotstar");
  assert.equal(digitalResolved.kind, "listing");
  assert.equal(digitalResolved.listing.id, "mkt-digital-jiohotstar");
  assert.equal(digitalResolved.listing.title, "JioHotstar Live Sports & Premium OTT Pack");

  const outdoorResolved = await resolveListingDetailById("mkt-outdoor-bandra-sea-link");
  assert.equal(outdoorResolved.kind, "listing");
  assert.equal(outdoorResolved.listing.id, "mkt-outdoor-bandra-sea-link");
  assert.equal(outdoorResolved.listing.title, "Bandra-Worli Sea Link Digital Corridor");

  const toiMktResolved = await resolveListingDetailById("mkt-news-times-of-india");
  assert.equal(toiMktResolved.kind, "listing");
  assert.equal(toiMktResolved.listing.id, "mkt-news-times-of-india");

  const adResolved = await resolveListingDetailById("AD-001");
  assert.equal(adResolved.kind, "listing");
  assert.equal(adResolved.listing.id, "AD-001");

  const unknownResolved = await resolveListingDetailById("nonexistent-archived-id-999");
  assert.equal(unknownResolved.kind, "not_found");
  assert.equal(unknownResolved.listing, null);

  // 3. Cart page & PublicationCardFlip both use resolveListingDetailHref; cart state is untouched
  const cartPageSrc = fs.readFileSync(path.join(root, "src/app/cart/page.jsx"), "utf8");
  const flipCardSrc = fs.readFileSync(path.join(root, "src/components/marketplace/PublicationCardFlip.jsx"), "utf8");
  assert.ok(cartPageSrc.includes("resolveListingDetailHref(item)"));
  assert.ok(!cartPageSrc.includes("`/marketplace/magazine/${item.id}`"), "cart/page.jsx must not fallback all non-newspapers to magazine");
  assert.ok(flipCardSrc.includes("resolveListingDetailHref("));
  assert.ok(!flipCardSrc.includes("`/marketplace/magazine/${item.id}`"), "PublicationCardFlip must use shared resolveListingDetailHref");

  // 4. Generic listing-unavailable message on /listings/[id]
  const listingPageSrc = fs.readFileSync(path.join(root, "src/app/listings/[id]/page.js"), "utf8");
  assert.ok(listingPageSrc.includes("Listing Not Found"));
  assert.ok(!listingPageSrc.includes("Magazine Not Found"));
});
