import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";

const root = process.cwd();
const USER_1 = "11111111-1111-4111-8111-111111111111";
const USER_2 = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "99999999-9999-4999-8999-999999999999";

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
  if (specifier.endsWith("/vendorOnboarding.js") || specifier.endsWith("/vendorOnboarding")) {
    return { shortCircuit: true, url: "mock:vendorOnboarding" };
  }
  if (specifier.endsWith("/db.js") || specifier.endsWith("/db")) {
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
        export const isServerSupabaseConfigured = () => true;
        export const getSupabaseServer = () => globalThis.__MOCK_ADMIN_SB__;
        export const getSupabasePublicServer = () => globalThis.__MOCK_ADMIN_SB__;
      \`,
    };
  }
  if (url === "mock:serverAuth") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export const enforceCsrf = () => null;
        export const getSessionUser = async () => globalThis.__MOCK_ADMIN_USER__;
        export const isAdminOrOps = (u) => Boolean(u && (u.role === "admin" || u.role === "ops"));
      \`,
    };
  }
  if (url === "mock:rateLimit") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`export const enforceRateLimit = () => null;\`,
    };
  }
  if (url === "mock:vendorOnboarding") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export class OnboardingConflictError extends Error {}
        export class OnboardingNotFoundError extends Error {}
        export class OnboardingUnavailableError extends Error {}
        export class OnboardingValidationError extends Error {}
        export const acceptVendorSubmission = async () => ({});
        export const declineVendorSubmission = async () => ({});
        export const resolveAppBaseUrl = () => "http://localhost:3000";
      \`,
    };
  }
  if (url === "mock:db") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`export const db = { get: () => [], find: () => null, insert: (_t, r) => r };\`,
    };
  }
  if (url.endsWith(".json")) {
    const fs = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    return {
      shortCircuit: true,
      format: "module",
      source: "export default " + fs.readFileSync(fileURLToPath(url), "utf8") + ";",
    };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript,${encodeURIComponent(loaderHookSource)}`);

const { enrichInquiriesWithProfileContacts } = await import("../src/lib/inquiryContactEnrichment.js");
const { GET: GET_BRAND_REQUESTS } = await import("../src/app/api/brand-requests/route.js");
const { GET: GET_VENDOR_SUBMISSIONS } = await import("../src/app/api/vendor-submissions/route.js");
const { GET: GET_ENQUIRY } = await import("../src/app/api/enquiry/route.js");

function createMockSupabase(tables, queryTracker = []) {
  return {
    from(table) {
      let inIds = null;
      const chain = {
        select() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        range() {
          return chain;
        },
        or() {
          return chain;
        },
        in(_col, ids) {
          inIds = ids;
          queryTracker.push({ table, ids });
          return chain;
        },
        then(resolve, reject) {
          try {
            let rows = [...(tables[table] || [])];
            if (Array.isArray(inIds)) {
              rows = rows.filter((r) => inIds.includes(r.id));
            }
            resolve({ data: rows, error: null });
          } catch (e) {
            reject(e);
          }
        },
      };
      return chain;
    },
  };
}

test("1. Contact enrichment associates multi-user authenticated inquiries without overwriting existing fields or fabricating missing data", async () => {
  const tracker = [];
  const sb = createMockSupabase(
    {
      profiles: [
        { id: USER_1, name: "Aarav Sharma", email: "aarav@brand1.test", phone: "+919876543210", company: "BrandOne Pvt Ltd" },
        { id: USER_2, name: "Priya Nair", email: "priya@host2.test", phone: "", company: "HostTwo Media" },
      ],
    },
    tracker
  );

  const inputRows = [
    // Authenticated user 1 missing phone & company -> enriched from USER_1 profile
    { id: "r1", user_id: USER_1, name: "Aarav Sharma", email: "custom@brand1.test", phone: "", company_name: "" },
    // Authenticated user 2 missing phone on both row & profile -> remains empty (no fabrication)
    { id: "r2", user_id: USER_2, name: "", email: "priya@host2.test", phone: "", company_name: "Custom Override Co" },
    // Guest inquiry without user_id -> preserved as-is
    { id: "r3", user_id: null, name: "Guest User", email: "guest@test.com", phone: "9123456789", company_name: "Guest Co" },
    // Complete inquiry -> existing contact fields never overwritten
    { id: "r4", user_id: USER_1, name: "Explicit Name", email: "explicit@brand1.test", phone: "9000011111", company_name: "Explicit Co" },
  ];

  const enriched = await enrichInquiriesWithProfileContacts(sb, inputRows, {
    name: "name",
    email: "email",
    phone: "phone",
    company: "company_name",
  });

  // r1 enriched missing fields, preserved custom email
  assert.equal(enriched[0].phone, "+919876543210");
  assert.equal(enriched[0].company_name, "BrandOne Pvt Ltd");
  assert.equal(enriched[0].email, "custom@brand1.test");

  // r2 enriched name from USER_2, preserved company override, phone remains empty
  assert.equal(enriched[1].name, "Priya Nair");
  assert.equal(enriched[1].company_name, "Custom Override Co");
  assert.equal(enriched[1].phone, "");

  // r3 guest preserved
  assert.equal(enriched[2].email, "guest@test.com");
  assert.equal(enriched[2].phone, "9123456789");

  // r4 complete row untouched
  assert.equal(enriched[3].name, "Explicit Name");
  assert.equal(enriched[3].email, "explicit@brand1.test");
  assert.equal(enriched[3].phone, "9000011111");
  assert.equal(enriched[3].company_name, "Explicit Co");

  // Only queried profiles for USER_1 and USER_2
  assert.equal(tracker.length, 1);
  assert.deepEqual(tracker[0].ids.sort(), [USER_1, USER_2].sort());
});

test("2. Admin GET endpoints return complete contact fields across brand_requests, vendor_submissions, and enquiries; unauthorized users are blocked", async () => {
  globalThis.__MOCK_ADMIN_SB__ = createMockSupabase({
    profiles: [
      { id: USER_1, name: "Aarav Sharma", email: "aarav@brand1.test", phone: "+919876543210", company: "BrandOne" },
      { id: USER_2, name: "Priya Nair", email: "priya@host2.test", phone: "+919988776655", company: "HostTwo" },
    ],
    brand_requests: [
      { id: "br-1", user_id: USER_1, name: "Aarav Sharma", email: "aarav@brand1.test", phone: "", company_name: "BrandOne", media_channel: "OOH", status: "New" },
      { id: "br-guest", user_id: null, name: "Guest Brand", email: "guestb@otz.test", phone: "9811122233", company_name: "Guest Brand Co", media_channel: "Digital", status: "New" },
    ],
    vendor_submissions: [
      { id: "vs-1", user_id: USER_2, name: "Priya Nair", email: "", phone: "+919988776655", business_name: "HostTwo", media_type: "Outdoor", status: "New" },
      { id: "vs-guest", user_id: null, name: "Guest Host", email: "guesth@otz.test", phone: "", business_name: "Guest Host Media", media_type: "Print", status: "New" },
    ],
    vendor_onboarding_tokens: [],
    enquiries: [
      { id: "enq-1", user_id: USER_1, user_name: "Aarav Sharma", user_email: "aarav@brand1.test", user_phone: "", user_company: "BrandOne", listing_title: "JioHotstar", message: "Quote pls" },
    ],
  });

  // Unauthorized brand user cannot access vendor_submissions
  globalThis.__MOCK_ADMIN_USER__ = { id: USER_1, role: "brand", email: "aarav@brand1.test" };
  const unauthVendor = await GET_VENDOR_SUBMISSIONS(new Request("http://localhost:3000/api/vendor-submissions"));
  assert.equal(unauthVendor.status, 403);

  // Admin receives enriched contact details across all 3 endpoints
  globalThis.__MOCK_ADMIN_USER__ = { id: ADMIN_ID, role: "admin", email: "admin@otz.test" };

  const brRes = await GET_BRAND_REQUESTS(new Request("http://localhost:3000/api/brand-requests"));
  assert.equal(brRes.status, 200);
  const brBody = await brRes.json();
  assert.equal(brBody.brand_requests[0].phone, "+919876543210");
  assert.equal(brBody.brand_requests[1].email, "guestb@otz.test");

  const vsRes = await GET_VENDOR_SUBMISSIONS(new Request("http://localhost:3000/api/vendor-submissions"));
  assert.equal(vsRes.status, 200);
  const vsBody = await vsRes.json();
  assert.equal(vsBody.submissions[0].email, "priya@host2.test");
  assert.equal(vsBody.submissions[1].phone, "");

  const enqRes = await GET_ENQUIRY(new Request("http://localhost:3000/api/enquiry"));
  assert.equal(enqRes.status, 200);
  const enqBody = await enqRes.json();
  assert.equal(enqBody.enquiries[0].brandName, "Aarav Sharma");
  assert.equal(enqBody.enquiries[0].brandEmail, "aarav@brand1.test");
  assert.equal(enqBody.enquiries[0].brandPhone, "+919876543210");
  assert.equal(enqBody.enquiries[0].brandCompany, "BrandOne");
});

test("3. AdminContactBlock and admin UI modals wire mailto:, tel:, and copy actions with safe missing-data guards", () => {
  const contactBlockSrc = fs.readFileSync(path.join(root, "src/components/admin/AdminContactBlock.jsx"), "utf8");
  const vendorModalSrc = fs.readFileSync(path.join(root, "src/components/admin/VendorSubmissionDetailModal.jsx"), "utf8");
  const adminPageSrc = fs.readFileSync(path.join(root, "src/app/admin/page.js"), "utf8");

  assert.ok(contactBlockSrc.includes("href={`mailto:${cleanEmail}`}"));
  assert.ok(contactBlockSrc.includes("href={buildTelHref(cleanPhone)}"));
  assert.ok(contactBlockSrc.includes("{cleanEmail && ("));
  assert.ok(contactBlockSrc.includes("{cleanPhone && ("));
  assert.ok(contactBlockSrc.includes("Copy Email"));
  assert.ok(contactBlockSrc.includes("Copy Phone"));
  assert.ok(vendorModalSrc.includes("<AdminContactBlock"));
  assert.ok(adminPageSrc.includes("<AdminContactBlock"));
});
