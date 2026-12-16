import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";

const { loadEnvConfig } = nextEnv;

const LOCAL_SUPABASE_URL = "http://127.0.0.1:54321";
const DB_CONTAINER = "supabase_db_OTZ";
const TEST_HOST = "127.0.0.1";
const TEST_PORT = 3198;
const BASE_URL = `http://${TEST_HOST}:${TEST_PORT}`;

const ADMIN_EMAIL = "test-onboarding-admin@otz.local";
const BRAND_EMAIL = "test-onboarding-brand@otz.local";
const TEST_PASS = "OtzOnboardingTest!2026";
const BRAND_REQ_EMAIL = "test-onboarding-brandreq@otz.local";
const VENDOR_ACCEPT_EMAIL = "test-onboarding-vendor-accept@otz.local";
const VENDOR_DECLINE_EMAIL = "test-onboarding-vendor-decline@otz.local";

function assertLocalUrl(url, label) {
  const normalized = (url || "").trim().replace(/\/+$/, "");
  assert.equal(
    normalized,
    LOCAL_SUPABASE_URL,
    `${label} must strictly target ${LOCAL_SUPABASE_URL}, got "${normalized || "(empty)"}"`
  );
  return normalized;
}

function parseEnvText(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[trimmed.slice(0, eq).trim()] = val;
  }
  return out;
}

function runLocalPsql(sql) {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      DB_CONTAINER,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-X",
      "-q",
      "-t",
      "-A",
    ],
    {
      input: sql,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }
  ).trim();
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function checkPortFree(host, port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, host);
  });
}

function startMockEmailSink() {
  const state = {
    failNext: false,
    messages: [],
  };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      let parsed = {};
      try {
        parsed = JSON.parse(body || "{}");
      } catch (_) {}
      if (state.failNext) {
        state.failNext = false;
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Simulated Resend 500 failure" }));
        return;
      }
      const id = `mock-msg-${state.messages.length + 1}`;
      state.messages.push({ id, ...parsed });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id }));
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        state,
        endpoint: `http://127.0.0.1:${addr.port}/emails`,
      });
    });
  });
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
    }
  } catch (_) {}
}

async function startNextDevServer(extraEnv) {
  const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [nextBin, "start", "-H", TEST_HOST, "-p", String(TEST_PORT)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let logs = "";
  let ready = false;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Next.js dev server on ${BASE_URL}\n${logs}`));
    }, 60000);

    const onData = (chunk) => {
      const text = chunk.toString();
      logs += text;
      if (!ready && (text.includes("Ready in") || text.includes(`http://${TEST_HOST}:${TEST_PORT}`))) {
        ready = true;
        clearTimeout(timer);
        resolve();
      }
    };

    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.once("exit", (code) => {
      if (!ready) {
        clearTimeout(timer);
        reject(new Error(`Next.js exited early (${code}):\n${logs}`));
      }
    });
  });

  return child;
}

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  ingest(res) {
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const pair = raw.split(";")[0];
      const eq = pair.indexOf("=");
      if (eq === -1) continue;
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (!val || raw.toLowerCase().includes("max-age=0")) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
  }
  header() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }
}

async function apiFetch(pathname, { method = "GET", jar = null, body = undefined, formData = null } = {}) {
  const headers = {
    Origin: BASE_URL,
    Referer: `${BASE_URL}/admin`,
  };
  if (jar && jar.header()) {
    headers.Cookie = jar.header();
  }
  let payload = body;
  if (formData) {
    payload = formData;
  } else if (body !== undefined && typeof body !== "string") {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  const res = await fetch(`${BASE_URL}${pathname}`, {
    method,
    headers,
    body: payload,
  });
  if (jar) jar.ingest(res);
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, json };
}

function getBaselineCountsAndDigest() {
  const countsRaw = runLocalPsql(`
    SELECT json_build_object(
      'ad_count', (SELECT count(*)::int FROM public.listings WHERE id LIKE 'AD-%'),
      'listings', (SELECT count(*)::int FROM public.listings),
      'brand_requests', (SELECT count(*)::int FROM public.brand_requests),
      'vendor_submissions', (SELECT count(*)::int FROM public.vendor_submissions),
      'tokens', (SELECT count(*)::int FROM public.vendor_onboarding_tokens),
      'audit_logs', (SELECT count(*)::int FROM public.audit_logs),
      'ad_digest', md5(COALESCE((SELECT string_agg(row_to_json(l)::text, '|' ORDER BY l.id) FROM public.listings l WHERE l.id LIKE 'AD-%'), ''))
    )::text;
  `);
  return JSON.parse(countsRaw);
}

async function run() {
  const root = process.cwd();
  loadEnvConfig(root);
  const envLocalPath = path.join(root, ".env.local");
  assert.ok(fs.existsSync(envLocalPath), ".env.local must exist for local integration testing");
  const envLocal = parseEnvText(fs.readFileSync(envLocalPath, "utf8"));

  assertLocalUrl(envLocal.NEXT_PUBLIC_SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL");
  assertLocalUrl(envLocal.SUPABASE_URL, "SUPABASE_URL");
  assert.ok(envLocal.SUPABASE_SERVICE_ROLE_KEY, "SUPABASE_SERVICE_ROLE_KEY required in .env.local");
  assert.ok(envLocal.NEXT_PUBLIC_SUPABASE_ANON_KEY, "NEXT_PUBLIC_SUPABASE_ANON_KEY required in .env.local");

  const portFree = await checkPortFree(TEST_HOST, TEST_PORT);
  assert.ok(portFree, `Port ${TEST_PORT} is already in use; aborting`);

  const adminClient = createClient(LOCAL_SUPABASE_URL, envLocal.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const baseline = getBaselineCountsAndDigest();
  console.log("Baseline local counts:", baseline);

  let sink = null;
  let nextServer = null;
  const createdAuthIds = [];
  const createdBrandReqIds = [];
  const createdVendorSubIds = [];
  const createdListingIds = [];
  const uploadedStorageObjects = [];

  try {
    sink = await startMockEmailSink();

    // Create temporary local auth users (admin + brand)
    const { data: adminCreated, error: adminErr } = await adminClient.auth.admin.createUser({
      email: ADMIN_EMAIL,
      password: TEST_PASS,
      email_confirm: true,
      app_metadata: { role: "admin" },
      user_metadata: { name: "Test Onboarding Admin" },
    });
    assert.ifError(adminErr);
    createdAuthIds.push(adminCreated.user.id);

    const { data: brandCreated, error: brandErr } = await adminClient.auth.admin.createUser({
      email: BRAND_EMAIL,
      password: TEST_PASS,
      email_confirm: true,
      app_metadata: { role: "brand" },
      user_metadata: { name: "Test Onboarding Brand" },
    });
    assert.ifError(brandErr);
    createdAuthIds.push(brandCreated.user.id);

    nextServer = await startNextDevServer({
      OTZ_TEST_RESEND_ENDPOINT: sink.endpoint,
      RESEND_API_KEY: "test-local-resend-key",
      EMAIL_FROM: "OTZ Test <onboarding@ownthezone.test>",
      ONBOARDING_TEST_RECIPIENT: "",
      NEXT_PUBLIC_APP_URL: BASE_URL,
      NEXT_PUBLIC_SUPABASE_URL: LOCAL_SUPABASE_URL,
      SUPABASE_URL: LOCAL_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: envLocal.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      SUPABASE_SERVICE_ROLE_KEY: envLocal.SUPABASE_SERVICE_ROLE_KEY,
    });

    const adminJar = new CookieJar();
    const brandJar = new CookieJar();

    // Sign in Admin & Brand
    const adminLogin = await apiFetch("/api/auth", {
      method: "POST",
      jar: adminJar,
      body: { action: "login-password", email: ADMIN_EMAIL, password: TEST_PASS },
    });
    assert.equal(adminLogin.status, 200, "Admin login failed");

    const brandLogin = await apiFetch("/api/auth", {
      method: "POST",
      jar: brandJar,
      body: { action: "login-password", email: BRAND_EMAIL, password: TEST_PASS },
    });
    assert.equal(brandLogin.status, 200, "Brand login failed");

    // 1. Authorization checks (unauthenticated 401 & non-admin 403)
    const unauthVs = await apiFetch("/api/vendor-submissions");
    assert.equal(unauthVs.status, 401);
    const brandVs = await apiFetch("/api/vendor-submissions", { jar: brandJar });
    assert.equal(brandVs.status, 403);
    const brandBr = await apiFetch("/api/brand-requests", { jar: brandJar });
    assert.equal(brandBr.status, 200);
    assert.equal(brandBr.json.brand_requests.length, 0, "Brand user must not see other brands' requests");
    const brandAdminPost = await apiFetch("/api/admin", {
      method: "POST",
      jar: brandJar,
      body: { action: "publish-listing", id: "AD-001" },
    });
    assert.equal(brandAdminPost.status, 403);

    // 2. Brand Request creation & admin retrieval + Proposal Shared / Approved status update
    const brCreate = await apiFetch("/api/brand-requests", {
      method: "POST",
      body: {
        name: "Test Brand Lead",
        company_name: "Test Brand Corp",
        email: BRAND_REQ_EMAIL,
        phone: "9820011223",
        media_channel: "Outdoor & OOH",
        request_details: { budget: "5L", city: "Mumbai" },
      },
    });
    assert.equal(brCreate.status, 200);
    const brandReqId = brCreate.json.request?.id || brCreate.json.id;
    assert.ok(brandReqId);
    createdBrandReqIds.push(brandReqId);

    const adminBrList = await apiFetch("/api/brand-requests", { jar: adminJar });
    assert.equal(adminBrList.status, 200);
    assert.ok(adminBrList.json.requests.some((r) => r.id === brandReqId));

    const brUpdate = await apiFetch("/api/brand-requests", {
      method: "PUT",
      jar: adminJar,
      body: { id: brandReqId, status: "Approved", admin_notes: "Deck shared on WhatsApp" },
    });
    assert.equal(brUpdate.status, 200);
    assert.equal(brUpdate.json.brand_request?.status || brUpdate.json.request?.status, "Approved");

    // 3. Vendor submission creation (one to accept, one to decline)
    const vs1Res = await apiFetch("/api/vendor-submissions", {
      method: "POST",
      body: {
        name: "Vikram Mehta",
        business_name: "Skyline Digital OOH",
        email: VENDOR_ACCEPT_EMAIL,
        phone: "9811122233",
        media_type: "Outdoor",
        media_category: "outdoor",
        location: "Mumbai",
      },
    });
    assert.equal(vs1Res.status, 200);
    const vsAcceptId = vs1Res.json.submission?.id || vs1Res.json.id;
    createdVendorSubIds.push(vsAcceptId);

    const vs2Res = await apiFetch("/api/vendor-submissions", {
      method: "POST",
      body: {
        name: "Neha Kapoor",
        business_name: "Local Flyers Co",
        email: VENDOR_DECLINE_EMAIL,
        phone: "9811199988",
        media_type: "BTL",
      },
    });
    assert.equal(vs2Res.status, 200);
    const vsDeclineId = vs2Res.json.submission?.id || vs2Res.json.id;
    createdVendorSubIds.push(vsDeclineId);

    const adminVsList = await apiFetch("/api/vendor-submissions", { jar: adminJar });
    assert.equal(adminVsList.status, 200);
    assert.ok(adminVsList.json.submissions.some((s) => s.id === vsAcceptId));
    assert.ok(adminVsList.json.submissions.some((s) => s.id === vsDeclineId));

    // 4. Accept while email fails -> surfaces email_delivery_status = 'failed' cleanly
    sink.state.failNext = true;
    const acceptFailEmail = await apiFetch("/api/vendor-submissions", {
      method: "PUT",
      jar: adminJar,
      body: { id: vsAcceptId, action: "accept", notes: "Looks solid" },
    });
    assert.equal(acceptFailEmail.status, 200);
    assert.equal(acceptFailEmail.json.emailResult.sent, false);
    assert.equal(acceptFailEmail.json.submission.email_delivery_status, "failed");

    // 5. Duplicate acceptance blocked with 409 (no email sent)
    const dupAccept = await apiFetch("/api/vendor-submissions", {
      method: "PUT",
      jar: adminJar,
      body: { id: vsAcceptId, action: "accept" },
    });
    assert.equal(dupAccept.status, 409);

    // 6. Resend onboarding invite (succeeds via mock sink)
    const msgCountBeforeResend = sink.state.messages.length;
    const resendRes = await apiFetch("/api/vendor-submissions", {
      method: "PUT",
      jar: adminJar,
      body: { id: vsAcceptId, action: "resend-onboarding", notes: "Resent invite" },
    });
    assert.equal(resendRes.status, 200);
    assert.equal(resendRes.json.emailResult.sent, true);
    assert.equal(resendRes.json.submission.status, "Onboarding Sent");
    assert.equal(sink.state.messages.length, msgCountBeforeResend + 1);

    const capturedEmail = sink.state.messages[sink.state.messages.length - 1];
    assert.equal(capturedEmail.to[0], VENDOR_ACCEPT_EMAIL);
    const match = capturedEmail.html.match(/\/vendor-onboarding\/([A-Za-z0-9_-]{20,})/);
    assert.ok(match && match[1], "Onboarding email HTML must contain secure token link");
    const onboardingToken = match[1];

    // Verify token is stored hashed only in Postgres
    const tokenHash = crypto.createHash("sha256").update(onboardingToken).digest("hex");
    const tokenDbRow = runLocalPsql(
      `SELECT count(*)::int FROM public.vendor_onboarding_tokens WHERE vendor_submission_id = ${sqlLiteral(vsAcceptId)} AND token_hash = ${sqlLiteral(tokenHash)} AND used_at IS NULL;`
    );
    assert.equal(Number(tokenDbRow), 1, "Hashed token must exist in vendor_onboarding_tokens");

    // 7. Invalid token rejected (404)
    const badTokRes = await apiFetch("/api/vendor-onboarding/invalid_nonexistent_token_1234567890abcdef");
    assert.equal(badTokRes.status, 404);

    // 8. Valid token GET + PATCH draft preservation
    const validTokGet = await apiFetch(`/api/vendor-onboarding/${onboardingToken}`);
    assert.equal(validTokGet.status, 200);
    assert.equal(validTokGet.json.submission.business_name, "Skyline Digital OOH");

    const patchDraft = await apiFetch(`/api/vendor-onboarding/${onboardingToken}`, {
      method: "PATCH",
      body: { draftPayload: { title: "BKC Junction Digital Billboard", raw_price: "150000" } },
    });
    assert.equal(patchDraft.status, 200);

    const afterPatchGet = await apiFetch(`/api/vendor-onboarding/${onboardingToken}`);
    assert.equal(afterPatchGet.json.draftPayload?.title, "BKC Junction Digital Billboard");

    // 9. File upload validation (reject invalid magic bytes, accept valid PNG)
    const fakeExeForm = new FormData();
    fakeExeForm.append("token", onboardingToken);
    fakeExeForm.append("kind", "photo");
    fakeExeForm.append("file", new Blob([Buffer.from("MZ-fake-exe-content")], { type: "image/png" }), "bad.png");
    const badUpload = await apiFetch("/api/vendor-onboarding/upload", {
      method: "POST",
      formData: fakeExeForm,
    });
    assert.equal(badUpload.status, 400);

    const minimalPng = Buffer.from(
      "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c636060600000000400012734270a0000000049454e44ae426082",
      "hex"
    );
    const validUploadForm = new FormData();
    validUploadForm.append("token", onboardingToken);
    validUploadForm.append("kind", "photo");
    validUploadForm.append("file", new Blob([minimalPng], { type: "image/png" }), "bkc-site.png");
    const goodUpload = await apiFetch("/api/vendor-onboarding/upload", {
      method: "POST",
      formData: validUploadForm,
    });
    assert.equal(goodUpload.status, 200);
    assert.ok(goodUpload.json.asset?.url);
    uploadedStorageObjects.push({
      bucket: goodUpload.json.asset.bucket,
      path: goodUpload.json.asset.path,
    });

    // 10. Submit complete vendor onboarding form -> creates submitted listing + invalidates token
    const submitRes = await apiFetch(`/api/vendor-onboarding/${onboardingToken}`, {
      method: "POST",
      body: {
        title: "BKC Junction Digital Billboard",
        categoryId: "outdoor",
        media_type: "Outdoor",
        description: "High-traffic 40x20 LED billboard at BKC entrance facing Bandra traffic.",
        parent_network: "Skyline Digital OOH",
        contact_name: "Vikram Mehta",
        contact_email: VENDOR_ACCEPT_EMAIL,
        contact_phone: "9811122233",
        operating_locations: ["Mumbai", "Maharashtra"],
        languages: ["English", "Hindi", "Marathi"],
        formats: ["Digital Billboard", "Gantry"],
        niche_tags: ["Corporate", "Auto"],
        visibility_metric: "1.8L Daily Eyeballs",
        reach_source: "Traffic Audit 2026",
        raw_price: 150000,
        specs: "40x20 ft P6 SMD LED Display",
        uploaded_photos: [goodUpload.json.asset],
        category_specs: { lighting: "Digital LED", dimensions: "40x20 ft" },
      },
    });
    assert.equal(submitRes.status, 200, `Submit failed: ${JSON.stringify(submitRes.json)}`);
    const listingId = submitRes.json.listingId || submitRes.json.listing?.id;
    assert.ok(listingId, "Submitted listingId must be returned");
    createdListingIds.push(listingId);
    assert.equal(submitRes.json.state || submitRes.json.listing?.state, "submitted");

    // Reusing the same onboarding token must fail with 410 (single-use enforced!)
    const reuseRes = await apiFetch(`/api/vendor-onboarding/${onboardingToken}`);
    assert.equal(reuseRes.status, 410);

    // 11. Unpublished ('submitted') listing is hidden from public GET /api/listings
    const publicBeforePublish = await apiFetch("/api/listings");
    assert.equal(publicBeforePublish.status, 200);
    assert.ok(
      !publicBeforePublish.json.listings.some((l) => l.id === listingId),
      "Submitted (unpublished) listing must NOT appear in public /api/listings"
    );

    // 12. Admin review -> edit -> request changes -> publish -> public marketplace visibility
    const markReview = await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: { action: "review-listing", id: listingId },
    });
    assert.equal(markReview.status, 200);
    assert.equal(markReview.json.listing.state, "under_review");

    const editDetails = await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: {
        action: "update-listing-details",
        id: listingId,
        updates: { title: "BKC Junction Prime LED Billboard", raw_price: 165000 },
      },
    });
    assert.equal(editDetails.status, 200);
    assert.equal(editDetails.json.listing.title, "BKC Junction Prime LED Billboard");

    const reqChanges = await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: { action: "request-changes-listing", id: listingId, reason: "Confirm night illumination hours" },
    });
    assert.equal(reqChanges.status, 200);
    assert.equal(reqChanges.json.listing.state, "changes_requested");

    const publishRes = await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: { action: "publish-listing", id: listingId },
    });
    assert.equal(publishRes.status, 200);
    assert.equal(publishRes.json.listing.state, "published");
    assert.equal(publishRes.json.listing.verified, true);

    const publicAfterPublish = await apiFetch("/api/listings");
    assert.equal(publicAfterPublish.status, 200);
    const liveListing = publicAfterPublish.json.listings.find((l) => l.id === listingId);
    assert.ok(liveListing, "Published listing must appear in public /api/listings");
    assert.equal(liveListing.title, "BKC Junction Prime LED Billboard");

    // 13. Decline workflow sends email & updates status
    const declineRes = await apiFetch("/api/vendor-submissions", {
      method: "PUT",
      jar: adminJar,
      body: { id: vsDeclineId, action: "decline", reason: "Outside current active BTL service markets." },
    });
    assert.equal(declineRes.status, 200);
    assert.equal(declineRes.json.submission.status, "Declined");
    assert.equal(declineRes.json.emailResult.sent, true);

    // 14. Retry outcome notification + reject-listing hides listing from public marketplace
    const retryNotif = await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: { action: "resend-listing-notification", id: listingId },
    });
    assert.equal(retryNotif.status, 200);
    assert.equal(retryNotif.json.notification?.sent, true);

    const rejectRes = await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: { action: "reject-listing", id: listingId, reason: "Rate card audit mismatch" },
    });
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.json.listing.state, "rejected");

    const publicAfterReject = await apiFetch("/api/listings");
    assert.equal(publicAfterReject.status, 200);
    assert.ok(
      !publicAfterReject.json.listings.some((l) => l.id === listingId),
      "Rejected listing must NOT appear in public /api/listings"
    );

    console.log("ALL 14 PHASE 9 INTEGRATION CHECKS PASSED!");
  } finally {
    if (nextServer) killProcessTree(nextServer);
    if (sink?.server) {
      await new Promise((r) => sink.server.close(r));
    }

    // Remove uploaded test files from local Supabase Storage
    for (const obj of uploadedStorageObjects) {
      if (obj?.bucket && obj?.path && !obj.bucket.includes("local-tmp")) {
        await adminClient.storage.from(obj.bucket).remove([obj.path]).catch(() => {});
      }
    }

    // Scoped cleanup of exact synthetic IDs only (never touches AD-001..AD-100)
    if (createdVendorSubIds.length > 0) {
      const vsIn = createdVendorSubIds.map(sqlLiteral).join(",");
      const extraListings = runLocalPsql(`
        SELECT DISTINCT id FROM public.listings
        WHERE id NOT LIKE 'AD-%'
          AND (vendor_submission_id IN (${vsIn})
            OR id IN (SELECT submitted_listing_id FROM public.vendor_onboarding_tokens WHERE vendor_submission_id IN (${vsIn}) AND submitted_listing_id IS NOT NULL));
      `);
      for (const id of extraListings.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
        if (!createdListingIds.includes(id)) createdListingIds.push(id);
      }
    }
    const safeListingIds = createdListingIds.filter((id) => !id.startsWith("AD-"));
    if (safeListingIds.length > 0 || createdVendorSubIds.length > 0 || createdBrandReqIds.length > 0) {
      const sqlParts = ["BEGIN;"];
      if (createdVendorSubIds.length > 0) {
        const vsIn = createdVendorSubIds.map(sqlLiteral).join(",");
        sqlParts.push(`DELETE FROM public.audit_logs WHERE entity_id IN (${vsIn});`);
        sqlParts.push(`DELETE FROM public.vendor_onboarding_tokens WHERE vendor_submission_id IN (${vsIn});`);
        sqlParts.push(`DELETE FROM public.vendor_submissions WHERE id IN (${vsIn});`);
      }
      if (safeListingIds.length > 0) {
        const listIn = safeListingIds.map(sqlLiteral).join(",");
        sqlParts.push(`DELETE FROM public.audit_logs WHERE entity_id IN (${listIn});`);
        sqlParts.push(`DELETE FROM public.listings WHERE id IN (${listIn}) AND id NOT LIKE 'AD-%';`);
      }
      if (createdBrandReqIds.length > 0) {
        const brIn = createdBrandReqIds.map(sqlLiteral).join(",");
        sqlParts.push(`DELETE FROM public.audit_logs WHERE entity_id IN (${brIn});`);
        sqlParts.push(`DELETE FROM public.brand_requests WHERE id IN (${brIn});`);
      }
      sqlParts.push("COMMIT;");
      runLocalPsql(sqlParts.join("\n"));
    }

    for (const uid of createdAuthIds) {
      await adminClient.auth.admin.deleteUser(uid).catch(() => {});
    }

    const finalCounts = getBaselineCountsAndDigest();
    assert.equal(finalCounts.ad_count, baseline.ad_count, "AD-* count must remain unchanged");
    assert.equal(finalCounts.ad_digest, baseline.ad_digest, "AD-* digest must remain unchanged");
    assert.equal(finalCounts.listings, baseline.listings, "Listings baseline restored");
    assert.equal(finalCounts.brand_requests, baseline.brand_requests, "Brand requests baseline restored");
    assert.equal(finalCounts.vendor_submissions, baseline.vendor_submissions, "Vendor submissions baseline restored");
    assert.equal(finalCounts.tokens, baseline.tokens, "Tokens baseline restored");
    assert.equal(finalCounts.audit_logs, baseline.audit_logs, "Audit logs baseline restored");
    console.log("Cleanup verified! Baseline counts and AD-* digest preserved:", finalCounts);
  }
}

run().catch((err) => {
  console.error("Integration test failed:", err);
  process.exitCode = 1;
});
