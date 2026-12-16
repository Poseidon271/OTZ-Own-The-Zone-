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
const TEST_PORT = 3195;
const BASE_URL = `http://${TEST_HOST}:${TEST_PORT}`;

const ADMIN_EMAIL = "test-mor-admin@otz.local";
const HOST1_EMAIL = "test-mor-host1@otz.local";
const HOST2_EMAIL = "test-mor-host2@otz.local";
const TEST_PASS = "OtzMediaReview!2026";

function parseEnvText(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[t.slice(0, eq).trim()] = v;
  }
  return out;
}

function runLocalPsql(sql) {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-X", "-q", "-t", "-A"],
    { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
  ).trim();
}

function sqlLiteral(val) {
  if (val === null || val === undefined) return "NULL";
  return `'${String(val).replace(/'/g, "''")}'`;
}

async function checkPortFree(host, port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => srv.close(() => resolve(true)));
    srv.listen(port, host);
  });
}

function startMockEmailSink() {
  const state = { failNext: false, messages: [] };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      let parsed = {};
      try { parsed = JSON.parse(body || "{}"); } catch (_) {}
      if (state.failNext) {
        state.failNext = false;
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Simulated Resend 500 error" }));
        return;
      }
      const id = `mor-msg-${state.messages.length + 1}`;
      state.messages.push({ id, ...parsed });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, state, endpoint: `http://127.0.0.1:${server.address().port}/emails` });
    });
  });
}

function killTree(child) {
  if (!child?.pid) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  } catch (_) {}
}

async function startNextServer(extraEnv) {
  const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [nextBin, "start", "-H", TEST_HOST, "-p", String(TEST_PORT)], {
    cwd: process.cwd(),
    env: { ...process.env, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  let ready = false;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout starting Next:\n${logs}`)), 60000);
    const onData = (c) => {
      const s = c.toString();
      logs += s;
      if (!ready && s.includes("Ready in")) {
        ready = true;
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.once("exit", (code) => {
      if (!ready) { clearTimeout(timer); reject(new Error(`Next exited (${code}):\n${logs}`)); }
    });
  });
  return child;
}

class CookieJar {
  constructor() { this.map = new Map(); }
  ingest(res) {
    const list = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const pair = raw.split(";")[0];
      const eq = pair.indexOf("=");
      if (eq === -1) continue;
      const k = pair.slice(0, eq).trim();
      const v = pair.slice(eq + 1).trim();
      if (!v || raw.toLowerCase().includes("max-age=0")) this.map.delete(k);
      else this.map.set(k, v);
    }
  }
  header() { return Array.from(this.map.entries()).map(([k, v]) => `${k}=${v}`).join("; "); }
}

async function apiFetch(pathname, { method = "GET", jar = null, body = undefined, formData = null } = {}) {
  const headers = { Origin: BASE_URL, Referer: `${BASE_URL}/admin` };
  if (jar?.header()) headers.Cookie = jar.header();
  let payload = body;
  if (formData) payload = formData;
  else if (body !== undefined && typeof body !== "string") {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE_URL}${pathname}`, { method, headers, body: payload, cache: "no-store" });
  if (jar) jar.ingest(res);
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

function getBaseline() {
  return JSON.parse(runLocalPsql(`
    SELECT json_build_object(
      'ad_count', (SELECT count(*)::int FROM public.listings WHERE id LIKE 'AD-%'),
      'listings', (SELECT count(*)::int FROM public.listings),
      'tokens', (SELECT count(*)::int FROM public.listing_update_tokens),
      'audit_logs', (SELECT count(*)::int FROM public.audit_logs),
      'ad_digest', md5(COALESCE((SELECT string_agg(row_to_json(l)::text, '|' ORDER BY l.id) FROM public.listings l WHERE l.id LIKE 'AD-%'), ''))
    )::text;
  `));
}

async function run() {
  const root = process.cwd();
  loadEnvConfig(root);
  const envLocal = parseEnvText(fs.readFileSync(path.join(root, ".env.local"), "utf8"));
  assert.equal((envLocal.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/+$/, ""), LOCAL_SUPABASE_URL);
  assert.ok(await checkPortFree(TEST_HOST, TEST_PORT), `Port ${TEST_PORT} already in use`);

  const adminClient = createClient(LOCAL_SUPABASE_URL, envLocal.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const baseline = getBaseline();
  let sink = null;
  let server = null;
  const createdAuthIds = [];
  const createdListingIds = [];
  const uploadedObjects = [];

  try {
    sink = await startMockEmailSink();

    for (const u of [
      { email: ADMIN_EMAIL, role: "admin", name: "MOR Admin" },
      { email: HOST1_EMAIL, role: "host", name: "Host One", company: "Host One Media" },
      { email: HOST2_EMAIL, role: "host", name: "Host Two", company: "Host Two Media" },
    ]) {
      const { data, error } = await adminClient.auth.admin.createUser({
        email: u.email,
        password: TEST_PASS,
        email_confirm: true,
        app_metadata: { role: u.role },
        user_metadata: { name: u.name, company: u.company || "OTZ" },
      });
      assert.ifError(error);
      createdAuthIds.push(data.user.id);
    }

    server = await startNextServer({
      OTZ_TEST_RESEND_ENDPOINT: sink.endpoint,
      RESEND_API_KEY: "test-local-mor-key",
      EMAIL_FROM: "OTZ Test <onboarding@ownthezone.test>",
      ONBOARDING_TEST_RECIPIENT: "",
      NEXT_PUBLIC_APP_URL: BASE_URL,
      NEXT_PUBLIC_SUPABASE_URL: LOCAL_SUPABASE_URL,
      SUPABASE_URL: LOCAL_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: envLocal.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      SUPABASE_SERVICE_ROLE_KEY: envLocal.SUPABASE_SERVICE_ROLE_KEY,
    });

    const adminJar = new CookieJar();
    const host1Jar = new CookieJar();
    const host2Jar = new CookieJar();

    assert.equal((await apiFetch("/api/auth", { method: "POST", jar: adminJar, body: { action: "login-password", email: ADMIN_EMAIL, password: TEST_PASS } })).status, 200);
    assert.equal((await apiFetch("/api/auth", { method: "POST", jar: host1Jar, body: { action: "login-password", email: HOST1_EMAIL, password: TEST_PASS } })).status, 200);
    assert.equal((await apiFetch("/api/auth", { method: "POST", jar: host2Jar, body: { action: "login-password", email: HOST2_EMAIL, password: TEST_PASS } })).status, 200);

    // 1. Host 1 submits two listings (including full 6-step rich inventory fields on listing 1)
    const makeListingPayload = (title, rich = false) => ({
      title,
      media_type: "Outdoor",
      parent_network: "Host One Network",
      geography: ["Mumbai", "Maharashtra"],
      niche_tags: ["Commuters", "Corporate"],
      language: ["English", "Hindi"],
      formats: ["Billboard", "Digital LED"],
      visibility_metric: "1.2L Daily Views",
      reach_source: "Traffic Audit",
      price_band: "₹1L - ₹2L",
      raw_price: 120000,
      specs: "Initial 20x10 hoarding",
      ...(rich
        ? {
            metadata: {
              subcategory: "Billboard",
              location: { city: "Mumbai", state: "Maharashtra", region: "India" },
              contact_name: "Host One Ops",
              contact_email: HOST1_EMAIL,
              contact_phone: "+91 9820011223",
              website_url: "https://hostone.example.com",
              social_links: {
                instagram: "https://instagram.com/hostone",
                linkedin: "https://linkedin.com/company/hostone",
              },
              company_overview: "Leading Western Corridor OOH network.",
              description: "High-visibility illuminated junction hoarding.",
              audience_demographics: "25-45 working professionals",
              availability: "Available Immediately",
              category_specs: {
                size_dimensions: "20x10 ft",
                illumination: "Frontlit LED",
              },
              pricing_packages: [
                {
                  name: "Standard Monthly",
                  specs: "1 hoarding • Flex print + mounting",
                  price: 120000,
                  unit: "per month",
                },
              ],
              additional_info: "Municipal permit valid through 2027.",
            },
          }
        : {}),
    });

    const sub1 = await apiFetch("/api/listings/submit", { method: "POST", jar: host1Jar, body: makeListingPayload("TEST-MOR-Approve-Flow", true) });
    assert.equal(sub1.status, 200);
    const listingApproveId = sub1.json.listingId;
    createdListingIds.push(listingApproveId);

    const sub2 = await apiFetch("/api/listings/submit", { method: "POST", jar: host1Jar, body: makeListingPayload("TEST-MOR-Reject-Flow") });
    assert.equal(sub2.status, 200);
    const listingRejectId = sub2.json.listingId;
    createdListingIds.push(listingRejectId);

    // 2. Appears in admin, hidden from public marketplace
    const adminList1 = await apiFetch("/api/listings?scope=admin", { jar: adminJar });
    assert.ok(adminList1.json.listings.some((l) => l.id === listingApproveId && l.state === "submitted"));
    const pub1 = await apiFetch("/api/listings");
    assert.ok(!pub1.json.listings.some((l) => l.id === listingApproveId));

    // Save internal admin note (must never leak to media owner)
    assert.equal((await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: { action: "update-listing-details", id: listingApproveId, updates: { metadata: { admin_review_notes: "SECRET_INTERNAL_NOTE" } } },
    })).status, 200);

    // 3. Admin requests more info while email fails -> DB state still updates to changes_requested!
    sink.state.failNext = true;
    const reqInfoFail = await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: {
        action: "request-changes-listing",
        id: listingApproveId,
        reason: "Please upload clear night-time photo and updated rate card.",
        requestedFields: ["Media Photos", "Rate Card / Pricing"],
      },
    });
    assert.equal(reqInfoFail.status, 200);
    assert.equal(reqInfoFail.json.listing.state, "changes_requested");
    assert.equal(reqInfoFail.json.listing.notification_status, "failed");
    assert.equal(reqInfoFail.json.notification.sent, false);

    // 4. Retry notification succeeds without changing listing state!
    const retryRes = await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: { action: "resend-listing-notification", id: listingApproveId },
    });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.json.listing.state, "changes_requested");
    assert.equal(retryRes.json.notification.sent, true);

    const email1 = sink.state.messages[sink.state.messages.length - 1];
    assert.equal(email1.to[0], HOST1_EMAIL);
    const token1 = email1.html.match(/\/media-owner-update\/([A-Za-z0-9_-]{20,})/)[1];

    // 5. Invalid token (404), cross-owner access (403), valid owner access (200, no internal notes)
    assert.equal((await apiFetch("/api/media-owner-update/invalid_token_1234567890abcdef")).status, 404);
    assert.equal((await apiFetch(`/api/media-owner-update/${token1}`, { jar: host2Jar })).status, 403);

    const ownerGet1 = await apiFetch(`/api/media-owner-update/${token1}`, { jar: host1Jar });
    assert.equal(ownerGet1.status, 200);
    assert.equal(ownerGet1.json.listing.metadata?.admin_review_notes, undefined, "Internal admin notes must not leak");

    // 6. Media owner uploads photo & resubmits -> state = resubmitted, token invalidated (410), hidden publicly
    const pngBuf = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c636060600000000400012734270a0000000049454e44ae426082", "hex");
    const upForm = new FormData();
    upForm.append("token", token1);
    upForm.append("kind", "photo");
    upForm.append("file", new Blob([pngBuf], { type: "image/png" }), "night-view.png");
    const upRes = await apiFetch("/api/media-owner-update/upload", { method: "POST", jar: host1Jar, formData: upForm });
    assert.equal(upRes.status, 200);
    uploadedObjects.push({ bucket: upRes.json.asset.bucket, path: upRes.json.asset.path });

    const resubmit1 = await apiFetch(`/api/media-owner-update/${token1}`, {
      method: "POST",
      jar: host1Jar,
      body: {
        raw_price: 135000,
        specs: "Updated 20x10 backlit hoarding with night lighting",
        uploaded_photos: [upRes.json.asset],
        owner_response_note: "Uploaded night photo and updated price.",
      },
    });
    assert.equal(resubmit1.status, 200);
    assert.equal(resubmit1.json.state, "resubmitted");

    // Token reuse rejected (410); resubmitted listing still hidden publicly
    assert.equal((await apiFetch(`/api/media-owner-update/${token1}`, { jar: host1Jar })).status, 410);
    assert.ok(!(await apiFetch("/api/listings")).json.listings.some((l) => l.id === listingApproveId));

    // 7. Round 2: Admin requests more info again -> history preserved -> Host resubmits again
    const reqInfo2 = await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: { action: "request-changes-listing", id: listingApproveId, reason: "Please also confirm reach source year." },
    });
    assert.equal(reqInfo2.status, 200);
    assert.ok(reqInfo2.json.listing.review_history.length >= 3, "Multiple rounds of review_history must be preserved");

    const email2 = sink.state.messages[sink.state.messages.length - 1];
    const token2 = email2.html.match(/\/media-owner-update\/([A-Za-z0-9_-]{20,})/)[1];

    // Expired token check on token2? First verify expired token rejection via SQL update on a dummy expired check after testing token2!
    const resubmit2 = await apiFetch(`/api/media-owner-update/${token2}`, {
      method: "POST",
      jar: host1Jar,
      body: { reach_source: "Traffic Audit 2026", owner_response_note: "Confirmed 2026 audit." },
    });
    assert.equal(resubmit2.status, 200);
    assert.equal(resubmit2.json.state, "resubmitted");

    // 8. Admin approves listing 1 -> published & visible publicly; notification sent
    const pubAction = await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: { action: "publish-listing", id: listingApproveId },
    });
    assert.equal(pubAction.status, 200);
    assert.equal(pubAction.json.listing.state, "published");
    assert.equal(pubAction.json.notification.sent, true);

    const publicLive = await apiFetch("/api/listings");
    const publishedMatch = publicLive.json.listings.find((l) => l.id === listingApproveId && l.raw_price === 135000);
    assert.ok(publishedMatch, "Approved listing must be visible publicly with updated price");
    assert.equal(publishedMatch.metadata?.contact_email, undefined, "Public listing must not expose contact_email");
    assert.equal(publishedMatch.metadata?.contact_phone, undefined, "Public listing must not expose contact_phone");
    assert.equal(publishedMatch.metadata?.supporting_documents, undefined, "Public listing must not expose supporting_documents");
    assert.equal(publishedMatch.metadata?.admin_review_notes, undefined, "Public listing must not expose admin_review_notes");

    // Confirm rich metadata survived multi-round resubmission & publication in admin view
    const adminAfterPub = await apiFetch("/api/listings?scope=admin", { jar: adminJar });
    const adminRich = adminAfterPub.json.listings.find((l) => l.id === listingApproveId);
    assert.equal(adminRich?.metadata?.website_url, "https://hostone.example.com");
    assert.equal(adminRich?.metadata?.subcategory, "Billboard");
    assert.equal(adminRich?.metadata?.category_specs?.illumination, "Frontlit LED");
    assert.equal(adminRich?.metadata?.pricing_packages?.[0]?.name, "Standard Monthly");

    // 9. Admin rejects listing 2 -> remains hidden publicly; notification sent
    const rejAction = await apiFetch("/api/admin", {
      method: "POST",
      jar: adminJar,
      body: { action: "reject-listing", id: listingRejectId, reason: "Duplicate zone" },
    });
    assert.equal(rejAction.status, 200);
    assert.equal(rejAction.json.listing.state, "rejected");
    assert.equal(rejAction.json.notification.sent, true);

    const publicAfterRej = await apiFetch("/api/listings");
    assert.ok(!publicAfterRej.json.listings.some((l) => l.id === listingRejectId));

    // 10. Expired token check
    const expRaw = crypto.randomBytes(32).toString("base64url");
    const expHash = crypto.createHash("sha256").update(expRaw).digest("hex");
    runLocalPsql(`
      INSERT INTO public.listing_update_tokens (listing_id, owner_account_id, owner_email, token_hash, requested_message, expires_at)
      VALUES (${sqlLiteral(listingApproveId)}, 'acc-test', ${sqlLiteral(HOST1_EMAIL)}, ${sqlLiteral(expHash)}, 'Expired test', now() - interval '1 hour');
    `);
    assert.equal((await apiFetch(`/api/media-owner-update/${expRaw}`, { jar: host1Jar })).status, 410);

    console.log("ALL MEDIA OWNER REVIEW & RESUBMISSION CHECKS PASSED!");
  } finally {
    if (server) killTree(server);
    if (sink?.server) await new Promise((r) => sink.server.close(r));

    for (const obj of uploadedObjects) {
      await adminClient.storage.from(obj.bucket).remove([obj.path]).catch(() => {});
    }

    const safeIds = createdListingIds.filter((id) => !id.startsWith("AD-"));
    if (safeIds.length > 0) {
      const inList = safeIds.map(sqlLiteral).join(",");
      runLocalPsql(`
        BEGIN;
        DELETE FROM public.audit_logs WHERE entity_id IN (${inList});
        DELETE FROM public.listing_update_tokens WHERE listing_id IN (${inList});
        DELETE FROM public.listings WHERE id IN (${inList}) AND id NOT LIKE 'AD-%';
        COMMIT;
      `);
    }

    for (const uid of createdAuthIds) {
      await adminClient.auth.admin.deleteUser(uid).catch(() => {});
    }

    const after = getBaseline();
    assert.equal(after.ad_count, baseline.ad_count);
    assert.equal(after.ad_digest, baseline.ad_digest);
    assert.equal(after.listings, baseline.listings);
    assert.equal(after.tokens, baseline.tokens);
    assert.equal(after.audit_logs, baseline.audit_logs);
    console.log("Cleanup verified! Baseline counts and AD-* digest preserved:", after);
  }
}

run().catch((err) => {
  console.error("Media owner review integration failed:", err);
  process.exitCode = 1;
});
