import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import nextEnv from "@next/env";

const { loadEnvConfig } = nextEnv;

const LOCAL_SUPABASE_URL = "http://127.0.0.1:54321";
const DB_CONTAINER = "supabase_db_OTZ";
const TEST_PORT = 3299;
const TEST_HOST = "127.0.0.1";
const BASE_URL = `http://${TEST_HOST}:${TEST_PORT}`;

const RUN_TOKEN = crypto.randomBytes(4).toString("hex");
const SYNTHETIC_BRAND_EMAIL = `test-phase5-brand-${RUN_TOKEN}@example.test`;
const SYNTHETIC_HOST_EMAIL = `test-phase5-host-${RUN_TOKEN}@example.test`;
const SYNTHETIC_LISTING_TITLE = `TEST-PHASE5-Host-Space-${RUN_TOKEN}`;
const SYNTHETIC_BRAND_COMPANY = `TEST-PHASE5-BrandCo-${RUN_TOKEN}`;
const SYNTHETIC_VENDOR_COMPANY = `TEST-PHASE5-VendorNet-${RUN_TOKEN}`;

function assertLocalUrl(value, label) {
  assert.ok(value, `${label} must be set`);
  const parsed = new URL(value);
  assert.ok(
    ["127.0.0.1", "localhost", "::1"].includes(parsed.hostname),
    `SAFETY ABORT: ${label} must target local host only, found "${parsed.hostname}"`
  );
  return value.replace(/\/+$/, "");
}

function parseEnvText(text) {
  const out = {};
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(?:"([^"]*)"|(.*))$/);
    if (m) out[m[1]] = m[2] !== undefined ? m[2] : (m[3] || "").trim();
  }
  return out;
}

function runLocalPsql(sql) {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tAc", sql],
    { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
  ).trim();
}

function sqlLiteral(v) {
  if (v === null || v === undefined) return "NULL";
  return `'${String(v).replace(/'/g, "''")}'`;
}

function canonicalJsonStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJsonStringify(item)).join(",")}]`;
  const sortedKeys = Object.keys(value).sort();
  return `{${sortedKeys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(value[k])}`).join(",")}}`;
}

function computeAdListingsDigest() {
  const fullRowsRaw = runLocalPsql(`
    SELECT COALESCE(json_agg(to_jsonb(l) ORDER BY l.id), '[]'::json)::text
    FROM public.listings l
    WHERE l.id LIKE 'AD-%';
  `);
  const parsed = JSON.parse(fullRowsRaw || "[]");
  return crypto.createHash("sha256").update(canonicalJsonStringify(parsed)).digest("hex");
}

function probePortConnect(port, host) {
  return new Promise((resolve) => {
    const s = net.createConnection({ port, host });
    const done = (v) => {
      s.removeAllListeners();
      s.destroy();
      resolve(v);
    };
    s.setTimeout(500);
    s.once("connect", () => done(true));
    s.once("timeout", () => done(false));
    s.once("error", () => done(false));
  });
}

async function launchOwnedNextServer(port, host, env) {
  const nextCliPath = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  assert.ok(fs.existsSync(nextCliPath), `Missing Next.js binary at ${nextCliPath}`);
  assert.equal(await probePortConnect(port, host), false, `Port ${port} already occupied`);

  const proc = spawn(process.execPath, [nextCliPath, "start", "-p", String(port), "-H", host], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
  });

  let exited = false;
  let readySeen = false;
  let stdoutLogs = "";
  let stderrLogs = "";

  const terminate = () => {
    if (proc.pid && !exited && proc.exitCode === null) {
      try {
        execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
      } catch (_) {
        try { proc.kill("SIGTERM"); } catch (_) {}
      }
    }
  };

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Server startup timeout.\nSTDOUT:\n${stdoutLogs}\nSTDERR:\n${stderrLogs}`)), 25000);
      proc.once("error", (err) => { clearTimeout(timer); exited = true; reject(err); });
      proc.once("exit", (code) => {
        exited = true;
        if (!readySeen) {
          clearTimeout(timer);
          reject(new Error(`Next server exited early (code=${code}).\n${stderrLogs}`));
        }
      });
      proc.stdout.on("data", (chunk) => {
        stdoutLogs += chunk.toString();
        if (!readySeen && /Ready in\s+\d+/i.test(stdoutLogs)) {
          readySeen = true;
          clearTimeout(timer);
          resolve();
        }
      });
      proc.stderr.on("data", (chunk) => { stderrLogs += chunk.toString(); });
    });

    const check = await fetch(`${BASE_URL}/api/listings?id=AD-001`);
    assert.equal(check.status, 200);
  } catch (err) {
    terminate();
    throw err;
  }

  return { proc, terminate };
}

function getSetCookies(res) {
  if (typeof res.headers.getSetCookie === "function") {
    return res.headers.getSetCookie();
  }
  const single = res.headers.get("set-cookie");
  return single ? [single] : [];
}

function extractCookieValue(setCookieHeaders, cookieName) {
  for (const h of setCookieHeaders) {
    const match = h.match(new RegExp(`^${cookieName}=([^;]+)`));
    if (match && match[1]) {
      return { raw: h, value: decodeURIComponent(match[1]) };
    }
  }
  return null;
}

async function main() {
  loadEnvConfig(process.cwd(), false);

  assertLocalUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL");
  assertLocalUrl(process.env.SUPABASE_URL, "SUPABASE_URL");
  assert.ok(fs.existsSync(path.join(process.cwd(), ".next")), ".next build required; run npm run build first.");

  const sbStatus = parseEnvText(
    execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "status", "-o", "env"], { encoding: "utf8" })
  );
  assert.equal(sbStatus.API_URL, LOCAL_SUPABASE_URL);

  const anonKey = sbStatus.ANON_KEY;
  const serviceKey = sbStatus.SERVICE_ROLE_KEY;
  const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const adminPassword = (process.env.ADMIN_PASSWORD || "").trim();
  const authSecret = (process.env.AUTH_SECRET || "").trim();

  assert.ok(anonKey && serviceKey && adminEmail && adminPassword && authSecret.length >= 16);

  const baseListings = Number(runLocalPsql("SELECT count(*) FROM public.listings;"));
  const baseAdCount = Number(runLocalPsql("SELECT count(*) FROM public.listings WHERE id LIKE 'AD-%';"));
  const baseAuditLogs = Number(runLocalPsql("SELECT count(*) FROM public.audit_logs;"));
  const baseSaved = Number(runLocalPsql("SELECT count(*) FROM public.saved_listings;"));
  const baseEnquiries = Number(runLocalPsql("SELECT count(*) FROM public.enquiries;"));
  const baseBrandReq = Number(runLocalPsql("SELECT count(*) FROM public.brand_requests;"));
  const baseVendorSub = Number(runLocalPsql("SELECT count(*) FROM public.vendor_submissions;"));
  const baseAdminSess = Number(runLocalPsql("SELECT count(*) FROM public.admin_sessions;"));
  const initialDigest = computeAdListingsDigest();

  let serverHandle = null;
  let brandUserId = null;
  let hostUserId = null;
  let createdListingId = null;
  let createdAdminJti = null;
  let primaryError = null;

  try {
    serverHandle = await launchOwnedNextServer(TEST_PORT, TEST_HOST, {
      ...process.env,
      NODE_ENV: "production",
      NEXT_PUBLIC_SUPABASE_URL: LOCAL_SUPABASE_URL,
      SUPABASE_URL: LOCAL_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    });

    // 1. Brand Signup via POST /api/auth -> httpOnly otz_session only, no raw tokens in JSON
    const brandPw = `BrandP5!${crypto.randomBytes(6).toString("hex")}`;
    const brandSignupRes = await fetch(`${BASE_URL}/api/auth`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: BASE_URL,
      },
      body: JSON.stringify({
        action: "signup",
        name: "Phase 5 Brand User",
        email: SYNTHETIC_BRAND_EMAIL,
        password: brandPw,
        phone: "9876500001",
        company: SYNTHETIC_BRAND_COMPANY,
        role: "brand",
      }),
    });
    const brandSignupBody = await brandSignupRes.json();
    assert.equal(brandSignupRes.status, 200, JSON.stringify(brandSignupBody));
    assert.equal(brandSignupBody.success, true);
    assert.equal(brandSignupBody.user.role, "brand");
    assert.equal(brandSignupBody.token, undefined);
    assert.equal(brandSignupBody.session, undefined);
    brandUserId = brandSignupBody.user.id;

    const brandSetCookies = getSetCookies(brandSignupRes);
    const brandSessionCookie = extractCookieValue(brandSetCookies, "otz_session");
    assert.ok(brandSessionCookie?.value, "Expected otz_session cookie on signup");
    assert.match(brandSessionCookie.raw, /HttpOnly/i);
    assert.match(brandSessionCookie.raw, /SameSite=Lax/i);
    const brandCookieHeader = `otz_session=${encodeURIComponent(brandSessionCookie.value)}`;

    // Verify GET /api/auth works via httpOnly cookie
    const brandSessCheck = await fetch(`${BASE_URL}/api/auth`, {
      method: "GET",
      headers: { Cookie: brandCookieHeader },
    });
    const brandSessData = await brandSessCheck.json();
    assert.equal(brandSessData.user?.id, brandUserId);

    // 2. CSRF rejection on state-changing requests with cross-origin Origin
    const csrfSavedRes = await fetch(`${BASE_URL}/api/saved-listings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: brandCookieHeader,
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ listing_id: "AD-001", listing_data: { title: "CSRF Test" } }),
    });
    assert.equal(csrfSavedRes.status, 403);

    const csrfEnqRes = await fetch(`${BASE_URL}/api/enquiry`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: brandCookieHeader,
        "Sec-Fetch-Site": "cross-site",
      },
      body: JSON.stringify({ message: "CSRF enquiry test" }),
    });
    assert.equal(csrfEnqRes.status, 403);

    // 3. Saved Listings CRUD using httpOnly otz_session cookie + same-origin Origin
    const savePost = await fetch(`${BASE_URL}/api/saved-listings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: brandCookieHeader, Origin: BASE_URL },
      body: JSON.stringify({
        listing_id: "AD-001",
        listing_data: { id: "AD-001", title: "Saved AD-001", dailyRate: 50000 },
      }),
    });
    assert.equal(savePost.status, 200);

    const saveGet1 = await fetch(`${BASE_URL}/api/saved-listings`, {
      headers: { Cookie: brandCookieHeader },
    });
    const saveGet1Body = await saveGet1.json();
    assert.equal(saveGet1.status, 200);
    assert.ok(saveGet1Body.saved_listings.some((s) => s.listing_id === "AD-001"));

    const saveDel = await fetch(`${BASE_URL}/api/saved-listings?listing_id=AD-001`, {
      method: "DELETE",
      headers: { Cookie: brandCookieHeader, Origin: BASE_URL },
    });
    assert.equal(saveDel.status, 200);

    const saveGet2 = await fetch(`${BASE_URL}/api/saved-listings`, {
      headers: { Cookie: brandCookieHeader },
    });
    const saveGet2Body = await saveGet2.json();
    assert.equal(saveGet2Body.saved_listings.length, 0);

    // 4. Host signup -> submit listing -> GET /api/listings?scope=host -> Admin login -> Publish -> Brand Enquiry -> Host Inbox
    const hostPw = `HostP5!${crypto.randomBytes(6).toString("hex")}`;
    const hostSignupRes = await fetch(`${BASE_URL}/api/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL },
      body: JSON.stringify({
        action: "signup",
        name: "Phase 5 Host User",
        email: SYNTHETIC_HOST_EMAIL,
        password: hostPw,
        phone: "9876500002",
        company: "TEST-PHASE5 Host Network",
        role: "host",
      }),
    });
    const hostSignupBody = await hostSignupRes.json();
    assert.equal(hostSignupRes.status, 200, JSON.stringify(hostSignupBody));
    assert.equal(hostSignupBody.user.role, "host");
    hostUserId = hostSignupBody.user.id;
    const hostCookie = extractCookieValue(getSetCookies(hostSignupRes), "otz_session")?.value;
    assert.ok(hostCookie);
    const hostCookieHeader = `otz_session=${encodeURIComponent(hostCookie)}`;

    const submitListingRes = await fetch(`${BASE_URL}/api/listings/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: hostCookieHeader, Origin: BASE_URL },
      body: JSON.stringify({
        title: SYNTHETIC_LISTING_TITLE,
        media_type: "OOH",
        parent_network: "TEST-PHASE5 Media Net",
        geography: ["Mumbai", "West"],
        niche_tags: ["Luxury", "Tech"],
        language: ["English"],
        formats: ["20x10 LED"],
        visibility_metric: "300K Weekly",
        reach_source: "OTZ Audit",
        price_band: "₹50K - ₹2L",
        raw_price: 95000,
        specs: "Phase 5 integration verification space",
      }),
    });
    const submitListingBody = await submitListingRes.json();
    assert.equal(submitListingRes.status, 200, JSON.stringify(submitListingBody));
    createdListingId = submitListingBody.listingId;
    assert.ok(createdListingId?.startsWith("lst-"));

    // Host sees listing in scope=host as submitted; public /api/listings does NOT return it yet
    const hostScopeRes = await fetch(`${BASE_URL}/api/listings?scope=host`, {
      headers: { Cookie: hostCookieHeader },
    });
    const hostScopeBody = await hostScopeRes.json();
    assert.equal(hostScopeRes.status, 200);
    const hostOwnedRow = hostScopeBody.listings.find((l) => l.id === createdListingId);
    assert.ok(hostOwnedRow);
    assert.equal(hostOwnedRow.state, "submitted");

    const prePubCheck = await fetch(`${BASE_URL}/api/listings?id=${encodeURIComponent(createdListingId)}`);
    assert.equal(prePubCheck.status, 404);

    // Admin login via /api/auth -> revocable httpOnly otz_session
    const adminLoginRes = await fetch(`${BASE_URL}/api/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL },
      body: JSON.stringify({
        action: "login-password",
        email: adminEmail,
        password: adminPassword,
      }),
    });
    const adminLoginBody = await adminLoginRes.json();
    assert.equal(adminLoginRes.status, 200, JSON.stringify(adminLoginBody));
    assert.equal(adminLoginBody.user.role, "admin");
    assert.equal(adminLoginBody.token, undefined);

    const adminCookie = extractCookieValue(getSetCookies(adminLoginRes), "otz_session")?.value;
    assert.ok(adminCookie?.startsWith("otz_adm."));
    const adminPayload = JSON.parse(Buffer.from(adminCookie.split(".")[1], "base64url").toString("utf8"));
    createdAdminJti = adminPayload.jti;
    assert.ok(createdAdminJti);
    const adminCookieHeader = `otz_session=${encodeURIComponent(adminCookie)}`;

    // Admin publishes host listing
    const pubRes = await fetch(`${BASE_URL}/api/admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookieHeader, Origin: BASE_URL },
      body: JSON.stringify({ action: "publish-listing", id: createdListingId }),
    });
    assert.equal(pubRes.status, 200);

    // Public detail page HTML renders 200 with listing title
    const ssrRes = await fetch(`${BASE_URL}/listings/${encodeURIComponent(createdListingId)}`);
    assert.equal(ssrRes.status, 200);
    const ssrHtml = await ssrRes.text();
    assert.ok(ssrHtml.includes(SYNTHETIC_LISTING_TITLE));

    // Brand submits enquiry for published listing -> Host inbox receives it
    const brandEnqRes = await fetch(`${BASE_URL}/api/enquiry`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: brandCookieHeader, Origin: BASE_URL },
      body: JSON.stringify({
        type: "listing",
        source: "phase5-integration",
        referenced_listing_id: createdListingId,
        message: "Phase 5 brand enquiry message",
        budget_band: "₹95,000",
      }),
    });
    assert.equal(brandEnqRes.status, 200);

    const hostEnqRes = await fetch(`${BASE_URL}/api/enquiry`, {
      headers: { Cookie: hostCookieHeader },
    });
    const hostEnqBody = await hostEnqRes.json();
    assert.equal(hostEnqRes.status, 200);
    assert.ok(hostEnqBody.enquiries.some((e) => e.referenced_listing_id === createdListingId));

    // 5. Brand request & Vendor submission flows
    const brRes = await fetch(`${BASE_URL}/api/brand-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: brandCookieHeader, Origin: BASE_URL },
      body: JSON.stringify({
        name: "Phase 5 Brand Contact",
        company_name: SYNTHETIC_BRAND_COMPANY,
        email: SYNTHETIC_BRAND_EMAIL,
        phone: "9876500001",
        media_channel: "OOH & Billboards",
        request_details: { industry: "Tech" },
      }),
    });
    assert.equal(brRes.status, 200);

    const vsRes = await fetch(`${BASE_URL}/api/vendor-submissions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: hostCookieHeader, Origin: BASE_URL },
      body: JSON.stringify({
        name: "Phase 5 Vendor Contact",
        company: SYNTHETIC_VENDOR_COMPANY,
        email: SYNTHETIC_HOST_EMAIL,
        phone: "9876500002",
        mediaType: "OOH",
      }),
    });
    assert.equal(vsRes.status, 200);

    // 6. Admin Logout Revocation -> same admin cookie must fail 401 afterward
    const adminPreLogout = await fetch(`${BASE_URL}/api/admin`, {
      headers: { Cookie: adminCookieHeader },
    });
    assert.equal(adminPreLogout.status, 200);

    const adminLogoutRes = await fetch(`${BASE_URL}/api/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookieHeader, Origin: BASE_URL },
      body: JSON.stringify({ action: "logout" }),
    });
    assert.equal(adminLogoutRes.status, 200);

    const adminReplayRes = await fetch(`${BASE_URL}/api/admin`, {
      headers: { Cookie: adminCookieHeader },
    });
    assert.equal(adminReplayRes.status, 401, "Expected revoked admin session cookie to return 401 on replay");

    console.log("PHASE5_LOCAL_INTEGRATION_SCENARIOS: PASS");
  } catch (err) {
    primaryError = err;
    throw err;
  } finally {
    if (serverHandle) serverHandle.terminate();

    try {
      const cleanupParts = ["BEGIN;"];

      if (createdListingId) {
        cleanupParts.push(`
          DELETE FROM public.enquiries WHERE referenced_listing_id = ${sqlLiteral(createdListingId)};
          DELETE FROM public.audit_logs WHERE entity = 'listings' AND entity_id = ${sqlLiteral(createdListingId)};
          DELETE FROM public.listings WHERE id = ${sqlLiteral(createdListingId)} AND id NOT LIKE 'AD-%';
        `);
      }

      if (brandUserId || hostUserId) {
        const uids = [brandUserId, hostUserId].filter(Boolean).map(sqlLiteral).join(", ");
        cleanupParts.push(`
          DELETE FROM public.saved_listings WHERE user_id IN (${uids});
          DELETE FROM public.enquiries WHERE user_id IN (${uids});
          DELETE FROM public.brand_requests WHERE user_id IN (${uids}) OR company_name = ${sqlLiteral(SYNTHETIC_BRAND_COMPANY)};
          DELETE FROM public.vendor_submissions WHERE user_id IN (${uids}) OR business_name = ${sqlLiteral(SYNTHETIC_VENDOR_COMPANY)};
          DELETE FROM public.profiles WHERE id IN (${uids});
          DELETE FROM auth.users WHERE id IN (${uids});
        `);
      }

      if (createdAdminJti) {
        cleanupParts.push(`DELETE FROM public.admin_sessions WHERE jti = ${sqlLiteral(createdAdminJti)};`);
      }

      cleanupParts.push(`
        DO $$
        BEGIN
          IF (SELECT count(*) FROM public.listings) <> ${baseListings}
             OR (SELECT count(*) FROM public.listings WHERE id LIKE 'AD-%') <> ${baseAdCount}
             OR (SELECT count(*) FROM public.audit_logs) <> ${baseAuditLogs}
             OR (SELECT count(*) FROM public.saved_listings) <> ${baseSaved}
             OR (SELECT count(*) FROM public.enquiries) <> ${baseEnquiries}
             OR (SELECT count(*) FROM public.brand_requests) <> ${baseBrandReq}
             OR (SELECT count(*) FROM public.vendor_submissions) <> ${baseVendorSub}
             OR (SELECT count(*) FROM public.admin_sessions) <> ${baseAdminSess} THEN
            RAISE EXCEPTION 'Phase 5 cleanup invariant mismatch';
          END IF;
        END;
        $$;
        COMMIT;
      `);

      runLocalPsql(cleanupParts.join("\n"));
      const postDigest = computeAdListingsDigest();
      assert.equal(postDigest, initialDigest, "AD-* full-row digest changed!");
      console.log("PHASE5_LOCAL_CLEANUP_VERIFICATION: PASS");
    } catch (cleanupErr) {
      console.error("Phase 5 cleanup failed:", cleanupErr.message || cleanupErr);
      if (!primaryError) throw cleanupErr;
    }
  }
}

main().catch((err) => {
  console.error("PHASE 5 INTEGRATION FAILED:", err);
  process.exit(1);
});
