import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";

const ROOT = process.cwd();
const PORT = 3198;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DB_CONTAINER = "supabase_db_OTZ";
const ALLOWED_LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

const TEST_LISTING_PUBLISHED = "TEST-CART-P4-L1";
const TEST_LISTING_DRAFT = "TEST-CART-P4-DRAFT";
const RUN_TAG = Date.now();

const EMAIL_BRAND_A = `test-p4-brand-a-${RUN_TAG}@otz.local.test`;
const EMAIL_BRAND_B = `test-p4-brand-b-${RUN_TAG}@otz.local.test`;
const EMAIL_BRAND_SUSP = `test-p4-brand-susp-${RUN_TAG}@otz.local.test`;
const EMAIL_HOST_1 = `test-p4-host-1-${RUN_TAG}@otz.local.test`;
const EMAIL_HOST_2 = `test-p4-host-2-${RUN_TAG}@otz.local.test`;
const EMAIL_ADMIN = `test-p4-admin-${RUN_TAG}@otz.local.test`;
const TEST_PASS = "OtzLocalTest#2026!";

function loadEnvLocal() {
  const envPath = path.join(ROOT, ".env.local");
  if (!fs.existsSync(envPath)) {
    throw new Error(".env.local is missing; refusing to run without explicit local config.");
  }
  const env = {};
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    env[k] = v;
  }
  return env;
}

function assertLocalUrl(rawUrl, label) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ${label}: ${rawUrl}`);
  }
  if (!ALLOWED_LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(`SAFETY ABORT: ${label} hostname "${parsed.hostname}" is not local.`);
  }
}

function runPsql(sql) {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres", "-t", "-A"],
    { input: sql, encoding: "utf8" }
  ).trim();
}

function sqlLit(val) {
  return `'${String(val).replace(/'/g, "''")}'`;
}

async function checkPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => {
      srv.close(() => resolve(true));
    });
    srv.listen(port, "127.0.0.1");
  });
}

function extractCookies(res) {
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const jar = {};
  for (const header of setCookies) {
    const first = header.split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) {
      jar[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
    }
  }
  return { jar, rawHeaders: setCookies };
}

function cookieHeader(jar) {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

async function apiFetch(pathname, { method = "GET", jar = null, body = undefined, origin = BASE_URL } = {}) {
  const headers = {};
  if (origin) headers.Origin = origin;
  if (jar && Object.keys(jar).length > 0) {
    headers.Cookie = cookieHeader(jar);
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(`${BASE_URL}${pathname}`, {
    method,
    headers,
    ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  const cookies = extractCookies(res);
  return { status: res.status, ok: res.ok, data, cookies };
}

async function createLocalSupabaseUser(supabaseUrl, serviceKey, { email, role, appRole, suspended = false }) {
  const res = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email,
      password: TEST_PASS,
      email_confirm: true,
      app_metadata: { provider: "email", role: appRole || role },
      user_metadata: { name: `Test ${role}`, role },
    }),
  });
  const body = await res.json();
  if (!res.ok || !body?.id) {
    throw new Error(`Failed to create local test user ${email}: ${JSON.stringify(body)}`);
  }
  if (suspended) {
    runPsql(
      `INSERT INTO public.profiles (id, email, role, metadata) VALUES (${sqlLit(body.id)}, ${sqlLit(email)}, ${sqlLit(role)}, '{"account_state":"suspended"}'::jsonb) ON CONFLICT (id) DO UPDATE SET metadata = '{"account_state":"suspended"}'::jsonb;`
    );
  } else {
    runPsql(
      `INSERT INTO public.profiles (id, email, role, metadata) VALUES (${sqlLit(body.id)}, ${sqlLit(email)}, ${sqlLit(role)}, '{}'::jsonb) ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, metadata = '{}'::jsonb;`
    );
  }
  return body.id;
}

async function main() {
  const env = loadEnvLocal();
  const supabaseUrl = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  assertLocalUrl(supabaseUrl, "SUPABASE_URL");
  if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY missing in .env.local");

  const portFree = await checkPortFree(PORT);
  if (!portFree) {
    throw new Error(`Port ${PORT} is already occupied; aborting.`);
  }

  const baseline = runPsql(
    "SELECT json_build_object('listings',(SELECT count(*) FROM public.listings),'brand_requests',(SELECT count(*) FROM public.brand_requests),'vendor_submissions',(SELECT count(*) FROM public.vendor_submissions),'enquiries',(SELECT count(*) FROM public.enquiries),'cart_items',(SELECT count(*) FROM public.cart_items),'auth_users',(SELECT count(*) FROM auth.users));"
  );
  const baselineCounts = JSON.parse(baseline);

  const createdUserIds = [];
  const createdEnquiryIds = [];
  let serverProc = null;

  try {
    console.log("1. Starting local Next.js server on", BASE_URL);
    serverProc = spawn("npx", ["next", "start", "-p", String(PORT), "-H", "127.0.0.1"], {
      cwd: ROOT,
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NODE_ENV: "production" },
    });

    await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("Timed out waiting for Next.js server readiness"));
        }
      }, 20000);

      const onData = (chunk) => {
        const txt = chunk.toString();
        if (!settled && (txt.includes("Ready in") || txt.includes(String(PORT)))) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      };
      serverProc.stdout.on("data", onData);
      serverProc.stderr.on("data", onData);
      serverProc.once("exit", (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`Next.js server exited prematurely with code ${code}`));
        }
      });
    });

    // 2. Auth Integration: Brand A signup via /api/auth + login + cookie + logout
    console.log("2. Testing Brand A signup, login, session persistence, and logout...");
    const signupRes = await apiFetch("/api/auth", {
      method: "POST",
      body: {
        action: "signup",
        name: "Phase4 Brand A",
        email: EMAIL_BRAND_A,
        password: TEST_PASS,
        role: "brand",
        company: "Phase4 Brand Co",
      },
    });
    assert.equal(signupRes.status, 200, `Signup failed: ${JSON.stringify(signupRes.data)}`);
    const brandAId = signupRes.data?.user?.id;
    assert.ok(brandAId, "Signup must return user.id");
    createdUserIds.push(brandAId);

    // Confirm email in local auth.users so password login works cleanly
    runPsql(`UPDATE auth.users SET email_confirmed_at = now() WHERE id = ${sqlLit(brandAId)};`);

    const loginARes = await apiFetch("/api/auth", {
      method: "POST",
      body: { action: "login", email: EMAIL_BRAND_A, password: TEST_PASS },
    });
    assert.equal(loginARes.status, 200, `Login A failed: ${JSON.stringify(loginARes.data)}`);
    assert.ok(loginARes.cookies.jar.otz_session, "Login must set otz_session cookie");
    assert.ok(
      loginARes.cookies.rawHeaders.some((h) => /HttpOnly/i.test(h) && h.startsWith("otz_session=")),
      "otz_session must be HttpOnly"
    );
    assert.equal(loginARes.data.accessToken, undefined, "Raw accessToken must not be returned in JSON");
    const jarA = loginARes.cookies.jar;

    const sessRes = await apiFetch("/api/auth", {
      method: "POST",
      jar: jarA,
      body: { action: "get-session" },
    });
    assert.equal(sessRes.status, 200);
    assert.equal(sessRes.data?.user?.id, brandAId);

    // Provision Brand B, Suspended Brand C, Host 1, Host 2, Admin
    const brandBId = await createLocalSupabaseUser(supabaseUrl, serviceKey, { email: EMAIL_BRAND_B, role: "brand" });
    const brandSuspId = await createLocalSupabaseUser(supabaseUrl, serviceKey, { email: EMAIL_BRAND_SUSP, role: "brand", suspended: true });
    const host1Id = await createLocalSupabaseUser(supabaseUrl, serviceKey, { email: EMAIL_HOST_1, role: "host" });
    const host2Id = await createLocalSupabaseUser(supabaseUrl, serviceKey, { email: EMAIL_HOST_2, role: "host" });
    const adminId = await createLocalSupabaseUser(supabaseUrl, serviceKey, { email: EMAIL_ADMIN, role: "admin", appRole: "admin" });
    createdUserIds.push(brandBId, brandSuspId, host1Id, host2Id, adminId);

    // Seed 1 published listing (Host 1) & 1 draft listing (Host 1)
    runPsql(`
      INSERT INTO public.listings (id, owner_account_id, owner_user_id, media_type, title, parent_network, geography, niche_tags, language, formats, visibility_metric, reach_source, price_band, raw_price, sponsorship_tiers, state, verified, is_otz_original, metadata)
      VALUES
        (${sqlLit(TEST_LISTING_PUBLISHED)}, 'acc-p4-test', ${sqlLit(host1Id)}, 'Newspaper', 'Phase 4 Published Test Listing', 'Test Network', '["Mumbai"]'::jsonb, '["News"]'::jsonb, '["English"]'::jsonb, '["Full Page"]'::jsonb, '100K', 'ABC', '₹50K', 50000, '[]'::jsonb, 'published', true, false, '{}'::jsonb),
        (${sqlLit(TEST_LISTING_DRAFT)}, 'acc-p4-test', ${sqlLit(host1Id)}, 'Newspaper', 'Phase 4 Draft Test Listing', 'Test Network', '["Mumbai"]'::jsonb, '["News"]'::jsonb, '["English"]'::jsonb, '["Full Page"]'::jsonb, '100K', 'ABC', '₹50K', 50000, '[]'::jsonb, 'submitted', false, false, '{}'::jsonb);
    `);

    const loginBRes = await apiFetch("/api/auth", { method: "POST", body: { action: "login", email: EMAIL_BRAND_B, password: TEST_PASS } });
    const jarB = loginBRes.cookies.jar;
    assert.ok(jarB.otz_session);

    const loginSuspRes = await apiFetch("/api/auth", { method: "POST", body: { action: "login", email: EMAIL_BRAND_SUSP, password: TEST_PASS } });
    assert.equal(loginSuspRes.status, 403, "Suspended account login must be rejected");

    // 3. Persistent Cart against real PostgreSQL
    console.log("3. Testing persistent cart CRUD, variants, empty specs, DB state, and limits...");
    const add1 = await apiFetch("/api/cart", {
      method: "POST",
      jar: jarA,
      body: {
        listing_id: "news-times-of-india",
        specs: "Front Page",
        duration: 3,
        listing_data: { title: "The Times of India", price: 150000 },
      },
    });
    assert.equal(add1.status, 200);
    assert.equal(add1.data.addedCount, 1);
    assert.equal(runPsql(`SELECT count(*) FROM public.cart_items WHERE user_id = ${sqlLit(brandAId)};`), "1");

    // Logout invalidates session; re-login restores cart
    const logoutARes = await apiFetch("/api/auth", { method: "POST", jar: jarA, body: { action: "logout" } });
    assert.equal(logoutARes.status, 200);
    const afterLogoutCart = await apiFetch("/api/cart", { jar: logoutARes.cookies.jar });
    assert.equal(afterLogoutCart.status, 401);

    const reloginARes = await apiFetch("/api/auth", { method: "POST", body: { action: "login", email: EMAIL_BRAND_A, password: TEST_PASS } });
    const jarA2 = reloginARes.cookies.jar;
    const restoredA = await apiFetch("/api/cart", { jar: jarA2 });
    assert.equal(restoredA.status, 200);
    assert.equal(restoredA.data.items.length, 1);
    const frontPageRowId = restoredA.data.items[0].cart_item_id;

    // Cross-user isolation
    const getB0 = await apiFetch("/api/cart", { jar: jarB });
    assert.equal(getB0.data.items.length, 0);
    const patchBOnA = await apiFetch("/api/cart", { method: "PATCH", jar: jarB, body: { id: frontPageRowId, duration: 9 } });
    assert.equal(patchBOnA.status, 404);
    await apiFetch(`/api/cart?id=${frontPageRowId}`, { method: "DELETE", jar: jarB });
    assert.equal(runPsql(`SELECT count(*) FROM public.cart_items WHERE user_id = ${sqlLit(brandAId)};`), "1");

    // Empty specs + second variant
    const addVariants = await apiFetch("/api/cart", {
      method: "POST",
      jar: jarA2,
      body: {
        items: [
          { listing_id: "news-times-of-india", specs: "", duration: 2 },
          { listing_id: "news-times-of-india", specs: "Back Page", duration: 4 },
        ],
      },
    });
    assert.equal(addVariants.status, 200);
    assert.equal(addVariants.data.addedCount, 2);
    assert.equal(runPsql(`SELECT count(*) FROM public.cart_items WHERE user_id = ${sqlLit(brandAId)};`), "3");

    // Duplicate POST idempotency
    const dupPost = await apiFetch("/api/cart", {
      method: "POST",
      jar: jarA2,
      body: { listing_id: "news-times-of-india", specs: "Front Page", duration: 1 },
    });
    assert.equal(dupPost.status, 200);
    assert.equal(dupPost.data.addedCount, 0);
    assert.equal(dupPost.data.items.find((i) => i.specs === "Front Page").duration, 3);

    // PATCH duration + updated_at
    const patchBack = await apiFetch("/api/cart", {
      method: "PATCH",
      jar: jarA2,
      body: { listing_id: "news-times-of-india", specs: "Back Page", duration: 6 },
    });
    assert.equal(patchBack.status, 200);
    assert.equal(patchBack.data.items.find((i) => i.specs === "Back Page").duration, 6);

    // Variant-specific DELETE
    const delFront = await apiFetch("/api/cart?listing_id=news-times-of-india&specs=Front%20Page", { method: "DELETE", jar: jarA2 });
    assert.equal(delFront.status, 200);
    assert.equal(delFront.data.items.length, 2);

    // Ambiguous DELETE without specs & without all_variants=true -> 400
    const ambigDel = await apiFetch("/api/cart?listing_id=news-times-of-india", { method: "DELETE", jar: jarA2 });
    assert.equal(ambigDel.status, 400);

    // Explicit all_variants=true
    const allVarDel = await apiFetch("/api/cart?listing_id=news-times-of-india&all_variants=true", { method: "DELETE", jar: jarA2 });
    assert.equal(allVarDel.status, 200);
    assert.equal(allVarDel.data.items.length, 0);

    // Clear cart user isolation
    await apiFetch("/api/cart", { method: "POST", jar: jarA2, body: { listing_id: "mag-india-today", specs: "Full Page", duration: 1 } });
    await apiFetch("/api/cart", { method: "POST", jar: jarB, body: { listing_id: "mag-india-today", specs: "Full Page", duration: 2 } });
    const clearA = await apiFetch("/api/cart?clear=true", { method: "DELETE", jar: jarA2 });
    assert.equal(clearA.status, 200);
    assert.equal(runPsql(`SELECT count(*) FROM public.cart_items WHERE user_id = ${sqlLit(brandAId)};`), "0");
    assert.equal(runPsql(`SELECT count(*) FROM public.cart_items WHERE user_id = ${sqlLit(brandBId)};`), "1");

    // Invalid/fabricated/unpublished IDs & limits (50 bulk, 200 total)
    assert.equal((await apiFetch("/api/cart", { method: "POST", jar: jarA2, body: { listing_id: "np-this-does-not-exist", specs: "Print" } })).status, 404);
    assert.equal((await apiFetch("/api/cart", { method: "POST", jar: jarA2, body: { listing_id: TEST_LISTING_DRAFT, specs: "Print" } })).status, 400);
    assert.equal((await apiFetch("/api/cart", { method: "POST", jar: jarA2, body: { listing_id: "mag-india-today", duration: 0 } })).status, 400);

    const over50 = Array.from({ length: 51 }, (_, i) => ({ listing_id: "mag-india-today", specs: `Cap-${i}` }));
    assert.equal((await apiFetch("/api/cart", { method: "POST", jar: jarA2, body: { items: over50 } })).status, 400);

    for (let c = 0; c < 4; c++) {
      const chunk = Array.from({ length: 50 }, (_, i) => ({ listing_id: "mag-india-today", specs: `Cap-${c * 50 + i}` }));
      const chunkRes = await apiFetch("/api/cart", { method: "POST", jar: jarA2, body: { items: chunk } });
      assert.equal(chunkRes.status, 200);
    }
    assert.equal((await apiFetch("/api/cart", { method: "POST", jar: jarA2, body: { listing_id: "mag-india-today", specs: "Cap-201" } })).status, 400);
    assert.equal(runPsql(`SELECT count(*) FROM public.cart_items WHERE user_id = ${sqlLit(brandAId)};`), "200");

    // 4. Enquiry Integration + Host 1 / Host 2 / Admin visibility
    console.log("4. Testing multi-listing enquiry persistence and Host/Admin inbox visibility...");
    const badEnq = await apiFetch("/api/enquiry", {
      method: "POST",
      jar: jarA2,
      body: {
        type: "marketplace_cart",
        source: "marketplace_cart",
        referenced_listing_id: "news-times-of-india, news-fake-id",
        message: "Should fail",
      },
    });
    assert.equal(badEnq.status, 404);

    const goodEnq = await apiFetch("/api/enquiry", {
      method: "POST",
      jar: jarA2,
      body: {
        type: "marketplace_cart",
        source: "marketplace_cart",
        referenced_listing_id: `news-times-of-india, ${TEST_LISTING_PUBLISHED}`,
        listing_title: "2 Media Opportunities",
        message: "1. Times - Duration: 2 Months - Est. Spend: ₹3,00,000\n2. Test - Duration: 1 Month - Est. Spend: ₹50,000",
        budget_band: "₹3,50,000",
        timeline: "Immediate",
      },
    });
    assert.equal(goodEnq.status, 200, `Enquiry submit failed: ${JSON.stringify(goodEnq.data)}`);
    createdEnquiryIds.push(goodEnq.data.enquiryId);

    const loginH1 = await apiFetch("/api/auth", { method: "POST", body: { action: "login", email: EMAIL_HOST_1, password: TEST_PASS } });
    const loginH2 = await apiFetch("/api/auth", { method: "POST", body: { action: "login", email: EMAIL_HOST_2, password: TEST_PASS } });
    const loginAdm = await apiFetch("/api/auth", { method: "POST", body: { action: "login", email: EMAIL_ADMIN, password: TEST_PASS } });

    const h1Inbox = await apiFetch("/api/enquiry", { jar: loginH1.cookies.jar });
    assert.equal(h1Inbox.status, 200);
    assert.ok(h1Inbox.data.enquiries.some((e) => e.id === goodEnq.data.enquiryId), "Host 1 must see multi-listing enquiry");

    const h2Inbox = await apiFetch("/api/enquiry", { jar: loginH2.cookies.jar });
    assert.equal(h2Inbox.status, 200);
    assert.equal(h2Inbox.data.enquiries.some((e) => e.id === goodEnq.data.enquiryId), false, "Host 2 must NOT see Host 1 enquiry");

    const admInbox = await apiFetch(`/api/enquiry?listingId=${TEST_LISTING_PUBLISHED}`, { jar: loginAdm.cookies.jar });
    assert.equal(admInbox.status, 200);
    assert.ok(admInbox.data.enquiries.some((e) => e.id === goodEnq.data.enquiryId), "Admin filter must find multi-listing enquiry");

    // 5. CSRF failure check
    console.log("5. Testing CSRF rejection...");
    const csrfFail = await apiFetch("/api/cart", {
      method: "POST",
      jar: jarA2,
      origin: "https://evil.example.com",
      body: { listing_id: "news-times-of-india", specs: "Front Page" },
    });
    assert.equal(csrfFail.status, 403);

    console.log("ALL_PHASE4_LOCAL_INTEGRATION_TESTS_PASSED");
  } finally {
    if (serverProc && serverProc.pid) {
      try {
        execFileSync("taskkill", ["/PID", String(serverProc.pid), "/T", "/F"], { stdio: "ignore" });
      } catch {}
    }

    // Strict scoped cleanup of ONLY synthetic test records
    if (createdUserIds.length > 0) {
      const uidsSql = createdUserIds.map(sqlLit).join(", ");
      const enqSql = createdEnquiryIds.length > 0 ? createdEnquiryIds.map(sqlLit).join(", ") : null;
      runPsql(`
        BEGIN;
        DELETE FROM public.cart_items WHERE user_id IN (${uidsSql});
        ${enqSql ? `DELETE FROM public.enquiries WHERE id IN (${enqSql});` : ""}
        DELETE FROM public.enquiries WHERE user_id IN (${uidsSql});
        DELETE FROM public.listings WHERE id IN (${sqlLit(TEST_LISTING_PUBLISHED)}, ${sqlLit(TEST_LISTING_DRAFT)});
        DELETE FROM public.profiles WHERE id IN (${uidsSql});
        DELETE FROM auth.users WHERE id IN (${uidsSql});
        COMMIT;
      `);
    }

    const after = JSON.parse(
      runPsql(
        "SELECT json_build_object('listings',(SELECT count(*) FROM public.listings),'brand_requests',(SELECT count(*) FROM public.brand_requests),'vendor_submissions',(SELECT count(*) FROM public.vendor_submissions),'enquiries',(SELECT count(*) FROM public.enquiries),'cart_items',(SELECT count(*) FROM public.cart_items),'auth_users',(SELECT count(*) FROM auth.users));"
      )
    );
    assert.deepEqual(after, baselineCounts, `Baseline mismatch after cleanup: ${JSON.stringify(after)} vs ${JSON.stringify(baselineCounts)}`);
    console.log("CLEANUP_AND_BASELINE_VERIFIED:", JSON.stringify(after));
  }
}

main().catch((err) => {
  console.error("PHASE4_INTEGRATION_FAILED:", err);
  process.exit(1);
});
