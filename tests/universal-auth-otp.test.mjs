import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";

const root = process.cwd();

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
  if (specifier === "next/headers") {
    return { shortCircuit: true, url: "mock:nextHeaders" };
  }
  if (specifier.startsWith("@/")) {
    let target = path.join(root, "src", specifier.slice(2));
    if (!target.endsWith(".js") && !target.endsWith(".mjs")) target += ".js";
    specifier = pathToFileURL(target).href;
  }
  if (specifier.endsWith("/supabaseServer.js") || specifier.endsWith("/supabaseServer")) {
    return { shortCircuit: true, url: "mock:supabaseServer" };
  }
  if (specifier.endsWith("/serverAuth.js") || specifier.endsWith("/serverAuth")) {
    return { shortCircuit: true, url: "mock:serverAuth" };
  }
  if (specifier.endsWith("/envServer.js") || specifier.endsWith("/envServer")) {
    return { shortCircuit: true, url: "mock:envServer" };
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
          redirect(url) {
            const cookieJar = [];
            return {
              status: 307,
              headers: new Map([["location", String(url)]]),
              _cookies: cookieJar,
              cookies: {
                set(name, value, opts) {
                  cookieJar.push({ name, value, opts });
                },
              },
            };
          },
        };
      \`,
    };
  }
  if (url === "mock:nextHeaders") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export async function cookies() {
          return {
            set(name, value, opts) {
              globalThis.__MOCK_COOKIES__?.push({ name, value, opts });
            },
          };
        }
      \`,
    };
  }
  if (url === "mock:supabaseServer") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export const isServerSupabaseConfigured = () => globalThis.__MOCK_SB_CONFIGURED__ ?? true;
        export const getSupabaseServer = () => globalThis.__MOCK_ADMIN_SB__;
        export const getSupabasePublicServer = (storage) => globalThis.__MOCK_PUBLIC_SB_FACTORY__ ? globalThis.__MOCK_PUBLIC_SB_FACTORY__(storage) : globalThis.__MOCK_PUBLIC_SB__;
      \`,
    };
  }
  if (url === "mock:serverAuth") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        import crypto from "node:crypto";
        export const enforceCsrf = () => null;
        export const extractSessionToken = () => null;
        export const getSessionUser = async () => globalThis.__MOCK_SESSION_USER__ ?? null;
        export const isAccountRestricted = (u, p) => Boolean(globalThis.__MOCK_RESTRICTED__ || u?.banned_until || p?.state === "suspended");
        export const isAdminOrOps = () => false;
        export const resolveVerifiedSupabaseRole = () => "brand";
        export const createRevocableAdminSession = async () => ({ token: "adm", expiresAt: new Date(Date.now() + 3600000).toISOString() });
        export const revokeAdminSessionByToken = async () => {};
        export const revokeAdminSessionsByEmail = async () => {};
        export const sanitizePublicRole = (r) => (String(r || "").trim().toLowerCase() === "host" ? "host" : "brand");
        export const sanitizeSessionUser = (u) => u;
        export const safeCompare = (a, b) => {
          const bufA = Buffer.from(String(a || ""));
          const bufB = Buffer.from(String(b || ""));
          return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
        };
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
  if (url === "mock:envServer") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export const isProduction = () => false;
        export const isValidUuid = (v) => /^[0-9a-f-]{36}$/i.test(String(v || ""));
        export const getAdminConfig = () => ({ adminEmail: "admin@otz.test", adminPassword: "SecretAdmin#Password123", isConfigured: true });
      \`,
    };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript,${encodeURIComponent(loaderHookSource)}`);

const otpRows = [];
const profileRows = [];
const authUsers = [];
const sentEmails = [];
globalThis.__MOCK_COOKIES__ = [];

function makeTableQuery(store) {
  const filters = [];
  let orderField = null;
  let orderAsc = true;
  let limitCount = null;
  let mode = "select";
  let updatePatch = null;
  let insertPayload = null;

  const matches = (row) =>
    filters.every(([op, col, val]) => {
      if (op === "eq") return row[col] === val;
      if (op === "ilike") return String(row[col] || "").toLowerCase() === String(val || "").toLowerCase();
      if (op === "is") return row[col] === val;
      return true;
    });

  const execute = async () => {
    if (mode === "insert") {
      const inserted = insertPayload.map((r, i) => {
        const rec = {
          id: r.id || `00000000-0000-4000-8000-${String(store.length + i + 1).padStart(12, "0")}`,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          invalidated_at: null,
          consumed_at: null,
          verified_at: null,
          registration_completed_at: null,
          verification_token_hash: null,
          verification_token_expires_at: null,
          ...r,
        };
        store.push(rec);
        return rec;
      });
      return { data: inserted, error: null };
    }
    if (mode === "upsert") {
      if (globalThis.__MOCK_FORCE_PROFILE_ERR__) {
        return { data: null, error: { message: "Simulated profile upsert failure" } };
      }
      for (const r of insertPayload) {
        const idx = store.findIndex((x) => x.id === r.id);
        if (idx >= 0) store[idx] = { ...store[idx], ...r };
        else store.push({ ...r });
      }
      return { data: insertPayload, error: null };
    }
    if (mode === "update") {
      const updated = [];
      for (const row of store) {
        if (matches(row)) {
          Object.assign(row, updatePatch, { updated_at: new Date().toISOString() });
          updated.push({ ...row });
        }
      }
      return { data: updated, error: null };
    }
    let rows = store.filter(matches).map((r) => ({ ...r }));
    if (orderField) {
      rows.sort((a, b) =>
        orderAsc
          ? String(a[orderField]).localeCompare(String(b[orderField]))
          : String(b[orderField]).localeCompare(String(a[orderField]))
      );
    }
    if (limitCount !== null) rows = rows.slice(0, limitCount);
    return { data: rows, error: null };
  };

  const chain = {
    select() { return chain; },
    insert(rows) { mode = "insert"; insertPayload = rows; return chain; },
    upsert(rows) { mode = "upsert"; insertPayload = rows; return chain; },
    update(patch) { mode = "update"; updatePatch = patch; return chain; },
    eq(col, val) { filters.push(["eq", col, val]); return chain; },
    ilike(col, val) { filters.push(["ilike", col, val]); return chain; },
    is(col, val) { filters.push(["is", col, val]); return chain; },
    order(col, opts = {}) { orderField = col; orderAsc = opts.ascending !== false; return chain; },
    limit(n) { limitCount = n; return chain; },
    async single() {
      const res = await execute();
      return { data: res.data?.[0] || null, error: res.error };
    },
    async maybeSingle() {
      const res = await execute();
      return { data: res.data?.[0] || null, error: res.error };
    },
    then(resolve, reject) {
      return execute().then(resolve, reject);
    },
  };
  return chain;
}

globalThis.__MOCK_ADMIN_SB__ = {
  from(table) {
    if (table === "email_otp_verifications") return makeTableQuery(otpRows);
    if (table === "profiles") return makeTableQuery(profileRows);
    return makeTableQuery([]);
  },
  auth: {
    admin: {
      async listUsers() {
        return { data: { users: authUsers }, error: null };
      },
      async createUser({ email, password, email_confirm, user_metadata, app_metadata }) {
        if (authUsers.some((u) => u.email === email)) {
          return { data: null, error: { message: "User already registered" } };
        }
        const user = {
          id: `11111111-1111-4111-8111-${String(authUsers.length + 1).padStart(12, "0")}`,
          email,
          password,
          email_confirmed_at: email_confirm ? new Date().toISOString() : null,
          user_metadata,
          app_metadata,
        };
        authUsers.push(user);
        return { data: { user }, error: null };
      },
      async deleteUser(userId) {
        const idx = authUsers.findIndex((u) => u.id === userId);
        if (idx >= 0) authUsers.splice(idx, 1);
        return { data: {}, error: null };
      },
    },
  },
};

globalThis.__MOCK_PUBLIC_SB__ = {
  auth: {
    async signInWithPassword({ email, password }) {
      const found = authUsers.find((u) => u.email === email && u.password === password);
      if (!found) return { data: null, error: { message: "Invalid login credentials" } };
      return {
        data: {
          user: found,
          session: {
            access_token: `sb-jwt-${found.id}`,
            expires_at: Math.floor(Date.now() / 1000) + 3600,
          },
        },
        error: null,
      };
    },
  },
};

const { setEmailTransportForTests } = await import("../src/lib/emailService.js");
const { resetRateLimitStore } = await import("../src/lib/rateLimit.js");
const { POST } = await import("../src/app/api/auth/route.js");

function makeReq(body) {
  return new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.1" },
    body: JSON.stringify(body),
  });
}

function resetAll() {
  otpRows.length = 0;
  profileRows.length = 0;
  authUsers.length = 0;
  sentEmails.length = 0;
  globalThis.__MOCK_COOKIES__.length = 0;
  resetRateLimitStore();
  setEmailTransportForTests(async (mail) => {
    sentEmails.push(mail);
    return { sent: true, id: `msg-${sentEmails.length}` };
  });
}

test("1. Universal auth UI consolidation & elimination of DEV OTP", () => {
  const authModalSrc = fs.readFileSync(path.join(root, "src/components/AuthModal.jsx"), "utf8");
  const loginSrc = fs.readFileSync(path.join(root, "src/app/login/page.js"), "utf8");
  const signupSrc = fs.readFileSync(path.join(root, "src/app/signup/page.js"), "utf8");
  const leadSrc = fs.readFileSync(path.join(root, "src/components/LeadPopup.jsx"), "utf8");
  const authRouteSrc = fs.readFileSync(path.join(root, "src/app/api/auth/route.js"), "utf8");

  assert.ok(authModalSrc.includes("export function UniversalAuthFlow"));
  assert.ok(loginSrc.includes("UniversalAuthFlow"));
  assert.ok(signupSrc.includes("UniversalAuthFlow"));
  assert.ok(!authModalSrc.includes("debugOtp"));
  assert.ok(!leadSrc.includes("debugOtp"));
  assert.ok(!leadSrc.includes("Dev OTP"));
  assert.ok(!authRouteSrc.includes("debugOtp"));
});

test("2. New user receives real email OTP, no Auth user exists prior to verification, and OTP is hashed & never returned", async () => {
  resetAll();

  const startRes = await POST(
    makeReq({ action: "start-email-auth", email: "newbrand@otz.test", role: "admin" })
  );
  assert.equal(startRes.status, 200);
  const startBody = await startRes.json();

  assert.equal(startBody.accountExists, false);
  assert.equal(startBody.nextStep, "otp");
  assert.equal(startBody.intendedRole, "brand"); // public signup cannot assign admin
  assert.equal("otp" in startBody, false);
  assert.equal("debugOtp" in startBody, false);

  // No Supabase Auth user or profile created yet
  assert.equal(authUsers.length, 0);
  assert.equal(profileRows.length, 0);

  // Real email dispatched with 6-digit code; DB stores only hash + salt
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, "newbrand@otz.test");
  const codeMatch = sentEmails[0].text.match(/\b(\d{6})\b/);
  assert.ok(codeMatch, "OTP email must contain a 6-digit code");
  assert.equal(otpRows.length, 1);
  assert.notEqual(otpRows[0].otp_hash, codeMatch[1]);
});

test("3. Existing account skips OTP and routes directly to password login", async () => {
  resetAll();
  authUsers.push({
    id: "99999999-9999-4999-8999-999999999999",
    email: "existing@otz.test",
    password: "OldPassword#123",
  });
  profileRows.push({
    id: "99999999-9999-4999-8999-999999999999",
    email: "existing@otz.test",
    role: "host",
  });

  const res = await POST(makeReq({ action: "start-email-auth", email: "existing@otz.test" }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.accountExists, true);
  assert.equal(body.nextStep, "password");
  assert.equal(sentEmails.length, 0);
  assert.equal(otpRows.length, 0);
});

test("4. Invalid, expired, reused OTPs and excessive attempts are blocked; resend cooldown enforced", async () => {
  resetAll();
  await POST(makeReq({ action: "start-email-auth", email: "host@otz.test", role: "host" }));
  const otp = sentEmails[0].text.match(/\b(\d{6})\b/)[1];

  // Resend within cooldown blocked (429)
  const cooldownRes = await POST(makeReq({ action: "send-email-otp", email: "host@otz.test", role: "host" }));
  assert.equal(cooldownRes.status, 429);

  // Wrong code 5 times locks challenge
  for (let i = 0; i < 5; i++) {
    const badRes = await POST(makeReq({ action: "verify-email-otp", email: "host@otz.test", code: "000000" }));
    assert.equal(badRes.status, i === 4 ? 429 : 400);
  }

  // Even correct OTP cannot be used once invalidated by excessive attempts
  const lockedRes = await POST(makeReq({ action: "verify-email-otp", email: "host@otz.test", code: otp }));
  assert.equal(lockedRes.status, 400);

  // Expired OTP rejected
  otpRows.length = 0;
  sentEmails.length = 0;
  await POST(makeReq({ action: "start-email-auth", email: "exp@otz.test", role: "brand" }));
  const expOtp = sentEmails[0].text.match(/\b(\d{6})\b/)[1];
  otpRows[0].expires_at = new Date(Date.now() - 60000).toISOString();
  const expRes = await POST(makeReq({ action: "verify-email-otp", email: "exp@otz.test", code: expOtp }));
  assert.equal(expRes.status, 400);
});

test("5. Failed email delivery fails closed and invalidates challenge", async () => {
  resetAll();
  setEmailTransportForTests(async () => ({ sent: false, configured: true, error: "Resend SMTP error" }));
  const res = await POST(makeReq({ action: "start-email-auth", email: "fail@otz.test", role: "brand" }));
  assert.equal(res.status, 502);
  assert.equal(otpRows.length, 1);
  assert.ok(otpRows[0].invalidated_at, "Challenge must be invalidated when email delivery fails");
});

test("6. Full verified registration creates Auth user, profile, HttpOnly cookie, blocks replay & legacy phone OTP", async () => {
  resetAll();

  const startRes = await POST(makeReq({ action: "start-email-auth", email: "newhost@otz.test", role: "host" }));
  assert.equal(startRes.status, 200);
  const otp = sentEmails[0].text.match(/\b(\d{6})\b/)[1];

  const verifyRes = await POST(makeReq({ action: "verify-email-otp", email: "newhost@otz.test", code: otp }));
  assert.equal(verifyRes.status, 200);
  const verifyBody = await verifyRes.json();
  assert.equal(verifyBody.verified, true);
  assert.ok(verifyBody.completionToken);

  // Reusing same OTP fails
  const reuseOtpRes = await POST(makeReq({ action: "verify-email-otp", email: "newhost@otz.test", code: otp }));
  assert.equal(reuseOtpRes.status, 400);

  // Still no Auth user before completion
  assert.equal(authUsers.length, 0);

  // Complete registration (trying to escalate role to ops must be sanitized to host/brand)
  const completeRes = await POST(
    makeReq({
      action: "complete-email-registration",
      email: "newhost@otz.test",
      completionToken: verifyBody.completionToken,
      name: "Host Partner",
      company: "Skyline Media",
      password: "StrongPassword#2026",
      role: "ops",
    })
  );
  assert.equal(completeRes.status, 200);
  const completeBody = await completeRes.json();
  assert.equal(completeBody.success, true);
  assert.equal(completeBody.authenticated, true);
  assert.equal(completeBody.user.role, "host");
  assert.equal(authUsers.length, 1);
  assert.ok(authUsers[0].email_confirmed_at);
  assert.equal(profileRows.length, 1);
  assert.equal(profileRows[0].role, "host");

  // HttpOnly otz_session cookie set, otz_token purged
  const sessionCookie = globalThis.__MOCK_COOKIES__.find((c) => c.name === "otz_session");
  assert.ok(sessionCookie && sessionCookie.opts.httpOnly === true);

  // Completion token cannot be replayed
  const replayRes = await POST(
    makeReq({
      action: "complete-email-registration",
      email: "newhost@otz.test",
      completionToken: verifyBody.completionToken,
      name: "Host Partner",
      password: "StrongPassword#2026",
    })
  );
  assert.equal(replayRes.status, 403);

  // Legacy phone OTP endpoints return 410
  const legacyReq = await POST(makeReq({ action: "request-otp", phone: "9999999999" }));
  assert.equal(legacyReq.status, 410);
  const legacyVer = await POST(makeReq({ action: "verify-otp", userId: "1", code: "123456" }));
  assert.equal(legacyVer.status, 410);
});

test("7. Additive OTP migration enforces RLS and revokes anon/authenticated access", () => {
  const mig = fs.readFileSync(
    path.join(root, "supabase/migrations/20261216120000_create_email_otp_verifications.sql"),
    "utf8"
  );
  assert.ok(mig.includes("CREATE TABLE IF NOT EXISTS public.email_otp_verifications"));
  assert.ok(mig.includes("ENABLE ROW LEVEL SECURITY"));
  assert.ok(mig.includes("REVOKE ALL ON TABLE public.email_otp_verifications FROM anon, authenticated"));
  assert.ok(mig.includes("GRANT ALL ON TABLE public.email_otp_verifications TO service_role"));
});

test("8. Resend sandbox sender defaults to onboarding@resend.dev, restricts OTP to owner email, and surfaces 401/403/429", async () => {
  resetAll();
  setEmailTransportForTests(null);

  const prevKey = process.env.RESEND_API_KEY;
  const prevFrom = process.env.EMAIL_FROM;
  const prevResendFrom = process.env.RESEND_FROM_EMAIL;
  const prevOwner = process.env.RESEND_OWNER_EMAIL;
  const prevFetch = globalThis.fetch;

  try {
    process.env.RESEND_API_KEY = "re_test_dummy_key";
    delete process.env.EMAIL_FROM;
    delete process.env.RESEND_FROM_EMAIL;
    process.env.RESEND_OWNER_EMAIL = "owner@otz.test";

    // Non-owner email rejected with 403 in onboarding@resend.dev sandbox mode
    const nonOwnerRes = await POST(
      makeReq({ action: "start-email-auth", email: "stranger@otz.test", role: "brand" })
    );
    assert.equal(nonOwnerRes.status, 403);

    // Owner email uses onboarding@resend.dev and surfaces Resend 401, 403, 429 cleanly
    for (const [statusCode, expectedHttp] of [
      [401, 502],
      [403, 403],
      [429, 429],
    ]) {
      otpRows.length = 0;
      let capturedBody = null;
      globalThis.fetch = async (_url, init) => {
        capturedBody = JSON.parse(init.body);
        return new Response(JSON.stringify({ message: `Simulated ${statusCode}` }), {
          status: statusCode,
          headers: { "Content-Type": "application/json" },
        });
      };

      const res = await POST(
        makeReq({ action: "start-email-auth", email: "owner@otz.test", role: "brand" })
      );
      assert.equal(res.status, expectedHttp);
      assert.equal(capturedBody.from, "OTZ <onboarding@resend.dev>");
      assert.deepEqual(capturedBody.to, ["owner@otz.test"]);
      const body = await res.json();
      assert.ok(body.error.includes(String(statusCode)));
    }
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
    if (prevFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = prevFrom;
    if (prevResendFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = prevResendFrom;
    if (prevOwner === undefined) delete process.env.RESEND_OWNER_EMAIL;
    else process.env.RESEND_OWNER_EMAIL = prevOwner;
  }
});

test("9. Concurrent OTP verification allows strictly one winner", async () => {
  resetAll();
  await POST(makeReq({ action: "start-email-auth", email: "race-otp@otz.test", role: "brand" }));
  const otp = sentEmails[0].text.match(/\b(\d{6})\b/)[1];

  const [r1, r2] = await Promise.all([
    POST(makeReq({ action: "verify-email-otp", email: "race-otp@otz.test", code: otp })),
    POST(makeReq({ action: "verify-email-otp", email: "race-otp@otz.test", code: otp })),
  ]);

  const statuses = [r1.status, r2.status].sort();
  assert.equal(statuses[0], 200);
  assert.notEqual(statuses[1], 200);
});

test("10. Concurrent registration completion allows one winner; expired or mismatched completion tokens fail", async () => {
  resetAll();
  await POST(makeReq({ action: "start-email-auth", email: "race-reg@otz.test", role: "brand" }));
  const otp = sentEmails[0].text.match(/\b(\d{6})\b/)[1];
  const verRes = await POST(makeReq({ action: "verify-email-otp", email: "race-reg@otz.test", code: otp }));
  const { completionToken } = await verRes.json();

  // Mismatched email rejected
  const mismatchRes = await POST(
    makeReq({
      action: "complete-email-registration",
      email: "other@otz.test",
      completionToken,
      name: "Mismatch User",
      password: "StrongPassword#2026",
    })
  );
  assert.equal(mismatchRes.status, 403);

  // Concurrent completion: strictly 1 succeeds, 1 Auth user created
  const [c1, c2] = await Promise.all([
    POST(
      makeReq({
        action: "complete-email-registration",
        email: "race-reg@otz.test",
        completionToken,
        name: "Race User",
        password: "StrongPassword#2026",
      })
    ),
    POST(
      makeReq({
        action: "complete-email-registration",
        email: "race-reg@otz.test",
        completionToken,
        name: "Race User",
        password: "StrongPassword#2026",
      })
    ),
  ]);
  const cStatuses = [c1.status, c2.status].sort();
  assert.deepEqual(cStatuses, [200, 403]);
  assert.equal(authUsers.length, 1);

  // Expired completion token rejected
  otpRows.length = 0;
  sentEmails.length = 0;
  await POST(makeReq({ action: "start-email-auth", email: "exp-tok@otz.test", role: "brand" }));
  const expOtp = sentEmails[0].text.match(/\b(\d{6})\b/)[1];
  const expVer = await POST(makeReq({ action: "verify-email-otp", email: "exp-tok@otz.test", code: expOtp }));
  const { completionToken: expToken } = await expVer.json();
  otpRows[0].verification_token_expires_at = new Date(Date.now() - 10000).toISOString();

  const expComp = await POST(
    makeReq({
      action: "complete-email-registration",
      email: "exp-tok@otz.test",
      completionToken: expToken,
      name: "Expired Token",
      password: "StrongPassword#2026",
    })
  );
  assert.equal(expComp.status, 400);
});

test("11. Profile upsert failure rolls back newly created Auth user without leaving orphans", async () => {
  resetAll();
  await POST(makeReq({ action: "start-email-auth", email: "rollback@otz.test", role: "host" }));
  const otp = sentEmails[0].text.match(/\b(\d{6})\b/)[1];
  const verRes = await POST(makeReq({ action: "verify-email-otp", email: "rollback@otz.test", code: otp }));
  const { completionToken } = await verRes.json();

  globalThis.__MOCK_FORCE_PROFILE_ERR__ = true;
  try {
    const res = await POST(
      makeReq({
        action: "complete-email-registration",
        email: "rollback@otz.test",
        completionToken,
        name: "Rollback Host",
        password: "StrongPassword#2026",
      })
    );
    assert.equal(res.status, 500);
    assert.equal(authUsers.length, 0, "Orphaned Auth user must be deleted on profile upsert failure");
  } finally {
    globalThis.__MOCK_FORCE_PROFILE_ERR__ = false;
  }
});

test("12. Rate-limit IP spoofing resistance & Phase 2 hardening migration SQL verification", async () => {
  const { getClientIp } = await import("../src/lib/rateLimit.js");

  // Client-prepended X-Forwarded-For entry cannot spoof trusted edge IP
  const spoofedReq = new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.99" },
  });
  assert.equal(getClientIp(spoofedReq), "203.0.113.99");

  const edgeReq = new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: {
      "x-forwarded-for": "1.2.3.4",
      "x-vercel-forwarded-for": "198.51.100.77",
    },
  });
  assert.equal(getClientIp(edgeReq), "198.51.100.77");

  const hardeningMig = fs.readFileSync(
    path.join(root, "supabase/migrations/20261216130000_harden_email_otp_rpcs.sql"),
    "utf8"
  );
  assert.ok(hardeningMig.includes("otz_auth_email_exists"));
  assert.ok(hardeningMig.includes("otz_increment_email_otp_attempt"));
  assert.ok(hardeningMig.includes("otz_issue_email_otp_atomic"));
  assert.ok(hardeningMig.includes("pg_advisory_xact_lock"));
  assert.ok(hardeningMig.includes("REVOKE ALL ON FUNCTION"));
  assert.ok(hardeningMig.includes("GRANT EXECUTE ON FUNCTION"));
});

test("13. Google OAuth PKCE configuration & shared UI entry points", () => {
  const sbClientSrc = fs.readFileSync(path.join(root, "src/lib/supabaseClient.js"), "utf8");
  const sbServerSrc = fs.readFileSync(path.join(root, "src/lib/supabaseServer.js"), "utf8");
  const authCtxSrc = fs.readFileSync(path.join(root, "src/context/AuthContext.js"), "utf8");
  const authModalSrc = fs.readFileSync(path.join(root, "src/components/AuthModal.jsx"), "utf8");

  assert.ok(sbClientSrc.includes('flowType: "pkce"'), "Browser client must enable PKCE");
  assert.ok(!sbClientSrc.includes("window.localStorage"), "Browser client must not store auth tokens in localStorage");
  assert.ok(sbClientSrc.includes("-code-verifier"), "Browser client must persist PKCE code verifier in cookie");
  assert.ok(sbServerSrc.includes('flowType: "pkce"'), "Server public client must enable PKCE");
  assert.ok(
    sbServerSrc.includes("persistSession: Boolean(storageAdapter)"),
    "Server public client must enable persistSession when custom PKCE storageAdapter is provided"
  );
  assert.ok(authCtxSrc.includes('provider: "google"'), "AuthContext must invoke Google OAuth");
  assert.ok(authCtxSrc.includes("/auth/callback"), "AuthContext must route Google OAuth through /auth/callback");
  assert.ok(authModalSrc.includes("Continue with Google"), "Shared UniversalAuthFlow must expose Google login");
});

test("14. /auth/callback handles cancelled OAuth, missing code, open redirects, PKCE verifier cookie, and role safety", async () => {
  resetAll();
  const { GET: CALLBACK_GET } = await import("../src/app/auth/callback/route.js");

  // 1. Cancelled OAuth redirects cleanly to /login?error=oauth_cancelled
  const cancelRes = await CALLBACK_GET(
    new Request("http://localhost:3000/auth/callback?error=access_denied&next=/marketplace")
  );
  assert.equal(cancelRes.status, 307);
  assert.ok(
    cancelRes.headers.get("location").includes("/login?error=oauth_cancelled"),
    "Cancelled OAuth must redirect to /login?error=oauth_cancelled"
  );

  // 2. Missing code redirects to /login?error=oauth_callback_failed (never /dashboard)
  const missingRes = await CALLBACK_GET(
    new Request("http://localhost:3000/auth/callback")
  );
  assert.equal(missingRes.status, 307);
  assert.ok(missingRes.headers.get("location").includes("/login?error=oauth_callback_failed"));

  // 3. Valid PKCE code reads verifier cookie, blocks role=admin escalation, sanitizes open redirect, sets HttpOnly otz_session
  let readVerifier = null;
  globalThis.__MOCK_PUBLIC_SB_FACTORY__ = (storage) => ({
    auth: {
      async exchangeCodeForSession(code) {
        readVerifier = storage?.getItem?.("sb-test-auth-token-code-verifier");
        storage?.removeItem?.("sb-test-auth-token-code-verifier");
        if (code !== "valid-pkce-code") {
          return { data: null, error: { message: "Invalid code" } };
        }
        return {
          data: {
            user: {
              id: "44444444-4444-4444-8444-444444444444",
              email: "googleuser@otz.test",
              app_metadata: { provider: "google" },
              user_metadata: { full_name: "Google User", role: "admin" },
            },
            session: {
              access_token: "sb-google-jwt-token",
              expires_at: Math.floor(Date.now() / 1000) + 3600,
            },
          },
          error: null,
        };
      },
    },
  });

  try {
    const req = new Request(
      "http://localhost:3000/auth/callback?code=valid-pkce-code&next=https://evil.example/phish&role=ops"
    );
    req.cookies = {
      get: (k) =>
        k === "sb-test-auth-token-code-verifier" ? { value: "pkce-verifier-xyz" } : undefined,
    };

    const okRes = await CALLBACK_GET(req);
    assert.equal(okRes.status, 307);
    assert.equal(readVerifier, "pkce-verifier-xyz");
    // Open redirect blocked -> falls back to /dashboard
    assert.equal(okRes.headers.get("location"), "http://localhost:3000/dashboard");

    // Profile created with safe role (brand, never admin/ops)
    assert.equal(profileRows.length, 1);
    assert.equal(profileRows[0].role, "brand");

    // HttpOnly otz_session cookie set, otz_token & PKCE cookie cleared
    const sessionCookie = okRes._cookies.find((c) => c.name === "otz_session");
    assert.ok(sessionCookie && sessionCookie.value === "sb-google-jwt-token" && sessionCookie.opts.httpOnly === true);
    const clearedVerifier = okRes._cookies.find((c) => c.name === "sb-test-auth-token-code-verifier");
    assert.ok(clearedVerifier && clearedVerifier.value === "");

    // 4. Cookie-based next & role without query params (clean redirectTo)
    profileRows.length = 0;
    const cookieReq = new Request("http://localhost:3000/auth/callback?code=valid-pkce-code");
    cookieReq.cookies = {
      get: (k) => {
        if (k === "sb-test-auth-token-code-verifier") return { value: "pkce-verifier-xyz" };
        if (k === "otz_oauth_next") return { value: "/marketplace" };
        if (k === "otz_oauth_role") return { value: "host" };
        return undefined;
      },
    };
    const cookieRes = await CALLBACK_GET(cookieReq);
    assert.equal(cookieRes.status, 307);
    assert.equal(cookieRes.headers.get("location"), "http://localhost:3000/marketplace");
    assert.equal(profileRows[0].role, "host");
    assert.ok(cookieRes._cookies.find((c) => c.name === "otz_oauth_next" && c.value === ""));
    assert.ok(cookieRes._cookies.find((c) => c.name === "otz_oauth_role" && c.value === ""));

    // 5. Existing Google user preserves existing profile fields without overwriting
    const existingRes = await CALLBACK_GET(cookieReq);
    assert.equal(existingRes.status, 307);
    assert.equal(profileRows.length, 1);
    assert.equal(profileRows[0].role, "host");

    // 6. Obsolete profiles.state column is never selected in callback or serverAuth
    const cbSrc = fs.readFileSync(path.join(root, "src/app/auth/callback/route.js"), "utf8");
    const srvAuthSrc = fs.readFileSync(path.join(root, "src/lib/serverAuth.js"), "utf8");
    assert.ok(!cbSrc.includes("id, state, metadata"), "callback must not select obsolete profiles.state");
    assert.ok(!srvAuthSrc.includes("id, state, metadata"), "serverAuth must not select obsolete profiles.state");

    // 7. Restricted account blocked
    globalThis.__MOCK_RESTRICTED__ = true;
    const suspRes = await CALLBACK_GET(req);
    assert.ok(suspRes.headers.get("location").includes("/login?error=account_unavailable"));
  } finally {
    globalThis.__MOCK_RESTRICTED__ = false;
    globalThis.__MOCK_PUBLIC_SB_FACTORY__ = null;
  }
});

test("15. LeadPopup Inquiry Details Saved modal hides Verify Email CTA for authenticated users and associates user_id", async () => {
  const leadSrc = fs.readFileSync(path.join(root, "src/components/LeadPopup.jsx"), "utf8");
  assert.ok(leadSrc.includes('useAuth } from "@/context/AuthContext"'), "LeadPopup must read auth state via useAuth");
  assert.ok(leadSrc.includes("const { user, loading: authLoading } = useAuth()"), "LeadPopup must destructure user and loading");
  assert.ok(leadSrc.includes("const showGuestAccountCta = !authLoading && !isAuthenticated"), "Guest CTA must be hidden while loading or authenticated");
  assert.ok(leadSrc.includes("{showGuestAccountCta && ("), "Verify Email & Create Account button must be gated by showGuestAccountCta");
  assert.ok(leadSrc.includes("Verify Email &amp; Create Account"));
  assert.ok(leadSrc.includes("Done"));

  // Server-side /api/auth register route behavior for guest submission
  resetAll();
  const guestRes = await POST(
    makeReq({
      action: "register",
      name: "Guest Brand",
      email: "guestbrand@otz.test",
      phone: "9876543210",
      company: "Guest Co",
      role: "brand",
      profileData: { niche: "FMCG" },
    })
  );
  assert.equal(guestRes.status, 200);
  const guestBody = await guestRes.json();
  assert.equal(guestBody.success, true);
  assert.equal(guestBody.leadSaved, true);
  assert.equal(guestBody.requiresAccountCreation, true);

  // Verify server-side authenticated session handling in /api/auth register branch
  const authRouteSrc = fs.readFileSync(path.join(root, "src/app/api/auth/route.js"), "utf8");
  assert.ok(authRouteSrc.includes("const sessionUser = await getSessionUser(request).catch(() => null);"));
  assert.ok(authRouteSrc.includes("requiresAccountCreation: !sessionUser"));
  assert.ok(authRouteSrc.includes("brandPayload.user_id = authenticatedUserId;"));
  assert.ok(authRouteSrc.includes("vendorPayload.user_id = authenticatedUserId;"));
});

test("16. Email status check failure (paused/unreachable Supabase) fails closed with 503 and does not issue OTP; verified Resend domain allows customer recipients", async () => {
  resetAll();
  const prevAdminSb = globalThis.__MOCK_ADMIN_SB__;

  // 1. Simulate Supabase fetch failure during checkEmailAccountExists
  globalThis.__MOCK_ADMIN_SB__ = {
    rpc: async () => ({ data: null, error: { message: "TypeError: fetch failed" } }),
    from: () => ({
      select: () => ({
        ilike: () => ({
          limit: () => ({
            maybeSingle: async () => {
              throw new TypeError("fetch failed");
            },
          }),
        }),
      }),
    }),
  };

  try {
    const res = await POST(
      makeReq({ action: "start-email-auth", email: "customer@example.com", role: "brand" })
    );
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.error, "Unable to verify email status. Please try again.");
    assert.equal("accountExists" in body, false);
    assert.equal(otpRows.length, 0);
    assert.equal(sentEmails.length, 0);
  } finally {
    globalThis.__MOCK_ADMIN_SB__ = prevAdminSb;
  }

  // 2. Verified custom domain EMAIL_FROM (mail.ownthezone.in) + RESEND_API_KEY delivers to arbitrary customer email
  resetAll();
  const prevKey = process.env.RESEND_API_KEY;
  const prevFrom = process.env.EMAIL_FROM;
  const prevReplyTo = process.env.EMAIL_REPLY_TO;
  const prevEndpoint = process.env.OTZ_TEST_RESEND_ENDPOINT;
  const prevFetch = globalThis.fetch;

  let capturedPayload = null;
  process.env.RESEND_API_KEY = "re_test_verified_key";
  process.env.EMAIL_FROM = "OTZ <no-reply@mail.ownthezone.in>";
  process.env.EMAIL_REPLY_TO = "support@ownthezone.in";
  delete process.env.OTZ_TEST_RESEND_ENDPOINT;
  setEmailTransportForTests(null);

  globalThis.fetch = async (_url, init) => {
    capturedPayload = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      async json() {
        return { id: "resend-msg-verified-1" };
      },
    };
  };

  try {
    const okRes = await POST(
      makeReq({ action: "start-email-auth", email: "arbitrary.customer@company.com", role: "brand" })
    );
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.nextStep, "otp");
    assert.equal(capturedPayload.from, "OTZ <no-reply@mail.ownthezone.in>");
    assert.equal(capturedPayload.reply_to, "support@ownthezone.in");
    assert.deepEqual(capturedPayload.to, ["arbitrary.customer@company.com"]);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
    if (prevFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = prevFrom;
    if (prevReplyTo === undefined) delete process.env.EMAIL_REPLY_TO;
    else process.env.EMAIL_REPLY_TO = prevReplyTo;
    if (prevEndpoint === undefined) delete process.env.OTZ_TEST_RESEND_ENDPOINT;
    else process.env.OTZ_TEST_RESEND_ENDPOINT = prevEndpoint;
  }
});
