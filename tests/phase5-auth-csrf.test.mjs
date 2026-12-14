import test from "node:test";
import assert from "node:assert/strict";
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
  if (
    specifier.endsWith("/envServer.js") ||
    specifier.endsWith("/envServer") ||
    specifier.endsWith("/lib/env.js") ||
    specifier.endsWith("/lib/env")
  ) {
    return { shortCircuit: true, url: "mock:envServer" };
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
          json: (body, init = {}) => ({
            status: init.status || 200,
            body,
            cookies: { set: () => {} },
          }),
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
          const st = globalThis.__OTZ_P5_STATE__;
          return {
            get: (name) => (st.requestCookies[name] ? { value: st.requestCookies[name] } : undefined),
            set: (name, value, opts) => {
              st.setCookies.push({ name, value, opts });
              if (value && (!opts?.expires || new Date(opts.expires).getTime() > Date.now())) {
                st.requestCookies[name] = value;
              } else {
                delete st.requestCookies[name];
              }
            },
          };
        }
      \`,
    };
  }

  if (url === "mock:envServer") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        const UUID_RE = ${UUID_REGEX};
        export function isProduction() { return globalThis.__OTZ_P5_STATE__.isProduction; }
        export function isValidUuid(v) { return typeof v === "string" && UUID_RE.test(v.trim()); }
        export function getAuthSecret() { return globalThis.__OTZ_P5_STATE__.authSecret; }
        export function getAdminConfig() {
          const st = globalThis.__OTZ_P5_STATE__;
          return {
            adminEmail: st.adminEmail,
            adminPassword: st.adminPassword,
            isConfigured: Boolean(st.adminEmail && st.adminPassword),
          };
        }
        export function getPublicSupabaseEnv() {
          const st = globalThis.__OTZ_P5_STATE__;
          return { url: "http://127.0.0.1:54321", anonKey: "mock-anon", isConfigured: st.supabaseConfigured };
        }
        export function getServerSupabaseEnv() {
          const st = globalThis.__OTZ_P5_STATE__;
          return {
            url: "http://127.0.0.1:54321",
            serviceRoleKey: "mock-service",
            usesPublicKey: false,
            isUrlValid: st.supabaseConfigured,
            isKeyValid: st.supabaseConfigured,
            isConfigured: st.supabaseConfigured,
          };
        }
        export function assertServerSupabaseEnv() { return getServerSupabaseEnv(); }
        export function assertProductionEnv() {}
        export function buildOwnerOrFilter(user, col = "email") {
          const parts = [];
          if (user && isValidUuid(user.id)) parts.push("user_id.eq." + user.id.trim());
          const clean = typeof user?.email === "string" ? user.email.trim().toLowerCase() : "";
          if (clean) parts.push(col + '.eq."' + clean + '"');
          return parts.length ? parts.join(",") : null;
        }
      \`,
    };
  }

  if (url === "mock:db") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        export function hashPassword(p) { return "hashed:" + p; }
        export function verifyPassword(p, h) { return h === "hashed:" + p; }
        export const db = {
          get: (t, fn = () => true) => (globalThis.__OTZ_P5_STATE__.fileDb[t] || []).filter(fn),
          find: (t, k, v) => (globalThis.__OTZ_P5_STATE__.fileDb[t] || []).find((x) => x[k] === v),
          insert: (t, rec) => {
            const st = globalThis.__OTZ_P5_STATE__;
            if (!st.fileDb[t]) st.fileDb[t] = [];
            const row = { id: rec.id || (t + "-" + (st.fileDb[t].length + 1)), ...structuredClone(rec) };
            st.fileDb[t].push(row);
            return row;
          },
          update: (t, k, v, u) => {
            const st = globalThis.__OTZ_P5_STATE__;
            let out = null;
            st.fileDb[t] = (st.fileDb[t] || []).map((x) => (x[k] === v ? (out = { ...x, ...u }) : x));
            return out;
          },
        };
        export default db;
      \`,
    };
  }

  if (url === "mock:supabaseServer") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        function getSt() { return globalThis.__OTZ_P5_STATE__; }
        function makeQuery(table) {
          const st = getSt();
          const filters = [];
          let insertRows = null;
          let updateData = null;
          function applyFilters(rows) {
            return rows.filter((row) => filters.every((f) => row[f.col] === f.val));
          }
          const chain = {
            select: () => chain,
            eq: (col, val) => { filters.push({ op: "eq", col, val }); return chain; },
            is: (col, val) => { filters.push({ op: "is", col, val }); return chain; },
            order: () => chain,
            limit: () => chain,
            insert: (rows) => { insertRows = rows; return chain; },
            update: (u) => { updateData = u; return chain; },
            maybeSingle: async () => {
              if (insertRows) {
                const row = structuredClone(insertRows[0]);
                st[table].push(row);
                return { data: structuredClone(row), error: null };
              }
              const matched = applyFilters(st[table] || []);
              return { data: matched[0] ? structuredClone(matched[0]) : null, error: null };
            },
            then: (resolve) => {
              if (insertRows) {
                const created = structuredClone(insertRows);
                st[table].push(...created);
                return resolve({ data: created, error: null });
              }
              if (updateData) {
                const matched = applyFilters(st[table] || []);
                for (const m of matched) Object.assign(m, structuredClone(updateData));
                return resolve({ data: structuredClone(matched), error: null });
              }
              return resolve({ data: structuredClone(applyFilters(st[table] || [])), error: null });
            },
          };
          return chain;
        }
        function makeClient() {
          const st = getSt();
          return {
            auth: {
              getUser: async (token) => {
                const u = st.tokens[token];
                return u ? { data: { user: structuredClone(u) }, error: null } : { data: { user: null }, error: { message: "Invalid" } };
              },
              signInWithPassword: async ({ email, password }) => {
                const entry = st.authCredentials[email.toLowerCase()];
                if (!entry || entry.password !== password) {
                  return { data: { user: null, session: null }, error: { message: "Invalid credentials" } };
                }
                return { data: { user: structuredClone(entry.user), session: { access_token: entry.token, expires_at: Math.floor(Date.now() / 1000) + 3600 } }, error: null };
              },
              admin: {
                signOut: async () => ({ error: null }),
              },
            },
            from: (t) => makeQuery(t),
          };
        }
        export function isServerSupabaseConfigured() { return getSt().supabaseConfigured; }
        export function getSupabaseServer() { return makeClient(); }
        export function getSupabasePublicServer() { return makeClient(); }
      \`,
    };
  }
  return nextLoad(url, context);
}
`;

register("data:text/javascript;base64," + Buffer.from(loaderHookSource).toString("base64"));

const HOST_1 = "11111111-1111-4111-8111-111111111111";
const HOST_2 = "22222222-2222-4222-8222-222222222222";
const BRAND_1 = "33333333-3333-4333-8333-333333333333";

function resetState() {
  globalThis.__OTZ_P5_STATE__ = {
    isProduction: true,
    supabaseConfigured: true,
    authSecret: "phase5-test-secret-key-minimum-32-chars",
    adminEmail: "ops-admin@test.local",
    adminPassword: "AdminStrongPassword!9",
    requestCookies: {},
    setCookies: [],
    fileDb: { accounts: [], users: [], sessions: [], admin_sessions: [] },
    admin_sessions: [],
    profiles: [
      { id: HOST_1, email: "host1@test.local", role: "host", full_name: "Host One", metadata: {} },
      { id: HOST_2, email: "host2@test.local", role: "host", full_name: "Host Two", metadata: {} },
      { id: BRAND_1, email: "brand1@test.local", role: "brand", full_name: "Brand One", metadata: {} },
    ],
    listings: [
      {
        id: "lst-h1-sub",
        owner_account_id: HOST_1,
        owner_user_id: HOST_1,
        media_type: "OOH",
        title: "Host 1 Pending",
        parent_network: "Net",
        geography: ["Mumbai"],
        niche_tags: ["B2B"],
        language: ["English"],
        formats: ["LED"],
        visibility_metric: "100k",
        reach_source: "Audit",
        price_band: "₹50K+",
        raw_price: 50000,
        sponsorship_tiers: [],
        state: "submitted",
        verified: false,
        is_otz_original: false,
        rejection_reason: null,
        metadata: {},
      },
      {
        id: "lst-h2-pub",
        owner_account_id: HOST_2,
        owner_user_id: HOST_2,
        media_type: "Digital",
        title: "Host 2 Published",
        parent_network: "Net2",
        geography: ["Delhi"],
        niche_tags: ["Tech"],
        language: ["English"],
        formats: ["Display"],
        visibility_metric: "200k",
        reach_source: "Audit",
        price_band: "₹75K+",
        raw_price: 75000,
        sponsorship_tiers: [],
        state: "published",
        verified: true,
        is_otz_original: false,
        rejection_reason: null,
        metadata: {},
      },
    ],
    tokens: {
      tokHost1: { id: HOST_1, email: "host1@test.local", email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: { role: "host" } },
      tokBrand1: { id: BRAND_1, email: "brand1@test.local", email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: { role: "brand" } },
    },
    authCredentials: {
      "brand1@test.local": {
        password: "pw",
        token: "tokBrand1",
        user: { id: BRAND_1, email: "brand1@test.local", email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: { role: "brand" } },
      },
    },
  };
}

const serverAuth = await import("@/lib/serverAuth");
const authRoute = await import("@/app/api/auth/route");
const listingsRoute = await import("@/app/api/listings/route");

test("1. validateCsrfRequest blocks cross-site/null origins, mismatched referers, and form-POST CSRF while allowing same-origin", async () => {
  resetState();

  // Safe GET always allowed
  assert.equal(serverAuth.validateCsrfRequest(new Request("http://localhost:3000/api/auth", {
    method: "GET",
    headers: { origin: "https://evil.example" },
  })).valid, true);

  // Cross-site Origin rejected
  const crossOrigin = serverAuth.validateCsrfRequest(new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: { host: "localhost:3000", origin: "https://evil.example" },
  }));
  assert.equal(crossOrigin.valid, false);
  assert.equal(crossOrigin.status, 403);

  // Null Origin rejected
  assert.equal(serverAuth.validateCsrfRequest(new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: { host: "localhost:3000", origin: "null" },
  })).valid, false);

  // Sec-Fetch-Site: cross-site rejected
  assert.equal(serverAuth.validateCsrfRequest(new Request("http://localhost:3000/api/auth", {
    method: "DELETE",
    headers: { host: "localhost:3000", "sec-fetch-site": "cross-site" },
  })).valid, false);

  // Cross-origin Referer without Origin rejected
  assert.equal(serverAuth.validateCsrfRequest(new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: { host: "localhost:3000", referer: "https://evil.example/csrf.html" },
  })).valid, false);

  // Cookie-authenticated HTML form POST without Origin/Referer rejected
  assert.equal(serverAuth.validateCsrfRequest(new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      "content-type": "application/x-www-form-urlencoded",
      cookie: "otz_session=abc",
    },
  })).valid, false);

  // Same-origin Origin allowed
  assert.equal(serverAuth.validateCsrfRequest(new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "sec-fetch-site": "same-origin",
      cookie: "otz_session=abc",
    },
  })).valid, true);
});

test("2. Admin session lifecycle: httpOnly cookie only, no raw token in JSON, explicit expiry, logout & email revocation", async () => {
  resetState();

  // Admin login issues httpOnly otz_session, clears otz_token, omits token/session from JSON, creates admin_sessions row
  const loginRes = await authRoute.POST(new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      action: "login-password",
      email: "ops-admin@test.local",
      password: "AdminStrongPassword!9",
    }),
  }));

  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.body.success, true);
  assert.equal(loginRes.body.user.role, "admin");
  assert.equal(loginRes.body.token, undefined);
  assert.equal(loginRes.body.session, undefined);
  assert.ok(loginRes.body.expiresAt);

  const sessionCookieSet = globalThis.__OTZ_P5_STATE__.setCookies.find((c) => c.name === "otz_session");
  const tokenCookieCleared = globalThis.__OTZ_P5_STATE__.setCookies.find((c) => c.name === "otz_token");
  assert.ok(sessionCookieSet);
  assert.equal(sessionCookieSet.opts.httpOnly, true);
  assert.equal(sessionCookieSet.opts.sameSite, "lax");
  assert.ok(sessionCookieSet.value.startsWith("otz_adm."));
  assert.ok(tokenCookieCleared);
  assert.equal(tokenCookieCleared.value, "");
  assert.equal(globalThis.__OTZ_P5_STATE__.admin_sessions.length, 1);

  const adminToken = sessionCookieSet.value;
  assert.equal((await serverAuth.verifySessionToken(adminToken)).role, "admin");

  // Token without jti is rejected even with valid signature
  const noJtiPayload = Buffer.from(JSON.stringify({
    id: "usr-admin-1",
    email: "ops-admin@test.local",
    role: "admin",
    exp: Date.now() + 60000,
  })).toString("base64url");
  const noJtiSig = crypto.createHmac("sha256", globalThis.__OTZ_P5_STATE__.authSecret).update(noJtiPayload).digest("base64url");
  assert.equal(await serverAuth.verifySessionToken(`otz_adm.${noJtiPayload}.${noJtiSig}`), null);

  // Logout immediately revokes the admin_sessions row so replaying the token fails
  const logoutRes = await authRoute.POST(new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "content-type": "application/json",
    },
    body: JSON.stringify({ action: "logout" }),
  }));
  assert.equal(logoutRes.status, 200);
  assert.ok(globalThis.__OTZ_P5_STATE__.admin_sessions[0].revoked_at);
  assert.equal(await serverAuth.verifySessionToken(adminToken), null);

  // Issuing two sessions and revoking by email invalidates both
  const s1 = await serverAuth.createRevocableAdminSession("ops-admin@test.local");
  const s2 = await serverAuth.createRevocableAdminSession("ops-admin@test.local");
  assert.equal((await serverAuth.verifySessionToken(s1.token)).role, "admin");
  assert.equal((await serverAuth.verifySessionToken(s2.token)).role, "admin");
  await serverAuth.revokeAdminSessionsByEmail("ops-admin@test.local", "account_suspended");
  assert.equal(await serverAuth.verifySessionToken(s1.token), null);
  assert.equal(await serverAuth.verifySessionToken(s2.token), null);
});

test("3. Password login for Brand user sets only httpOnly otz_session and never leaks access tokens", async () => {
  resetState();

  const res = await authRoute.POST(new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "content-type": "application/json",
    },
    body: JSON.stringify({ action: "login-password", email: "brand1@test.local", password: "pw" }),
  }));

  assert.equal(res.status, 200);
  assert.equal(res.body.user.role, "brand");
  assert.equal(res.body.token, undefined);
  assert.equal(res.body.session, undefined);
  const sessCookie = globalThis.__OTZ_P5_STATE__.setCookies.find((c) => c.name === "otz_session");
  assert.equal(sessCookie.value, "tokBrand1");
  assert.equal(sessCookie.opts.httpOnly, true);
});

test("4. GET /api/listings?scope=host enforces auth and returns only the authenticated host's listings", async () => {
  resetState();

  // Unauthenticated rejected
  const unauthRes = await listingsRoute.GET(new Request("http://localhost:3000/api/listings?scope=host"));
  assert.equal(unauthRes.status, 401);

  // Brand role rejected
  const brandRes = await listingsRoute.GET(new Request("http://localhost:3000/api/listings?scope=host", {
    headers: { cookie: "otz_session=tokBrand1" },
  }));
  assert.equal(brandRes.status, 403);

  // Host 1 sees only Host 1's submitted listing, not Host 2's listing
  const hostRes = await listingsRoute.GET(new Request("http://localhost:3000/api/listings?scope=host", {
    headers: { cookie: "otz_session=tokHost1" },
  }));
  assert.equal(hostRes.status, 200);
  assert.equal(hostRes.body.listings.length, 1);
  assert.equal(hostRes.body.listings[0].id, "lst-h1-sub");
});
