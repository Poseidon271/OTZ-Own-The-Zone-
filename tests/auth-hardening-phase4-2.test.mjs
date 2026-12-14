import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { register } from "node:module";
import path from "node:path";
import * as provisionCli from "../scripts/provision-admin-claim.mjs";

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
          redirect: (target) => {
            const cookieLog = [];
            return {
              status: 307,
              location: String(target),
              cookies: {
                set: (name, value, opts) => cookieLog.push({ name, value, opts }),
              },
              _cookies: cookieLog,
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
          const st = globalThis.__OTZ_P43_STATE__;
          return {
            get: (name) => (st.requestCookies[name] ? { value: st.requestCookies[name] } : undefined),
            set: (name, value, opts) => {
              st.setCookies.push({ name, value, opts });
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
        export function isProduction() { return globalThis.__OTZ_P43_STATE__.isProduction; }
        export function isValidUuid(v) { return typeof v === "string" && UUID_RE.test(v.trim()); }
        export function getAuthSecret() { return globalThis.__OTZ_P43_STATE__.authSecret; }
        export function getAdminConfig() {
          const st = globalThis.__OTZ_P43_STATE__;
          return {
            adminEmail: st.adminEmail,
            adminPassword: st.adminPassword,
            isConfigured: Boolean(st.adminEmail && st.adminPassword),
          };
        }
        export function getPublicSupabaseEnv() {
          const st = globalThis.__OTZ_P43_STATE__;
          return {
            url: "http://127.0.0.1:54321",
            anonKey: "mock-anon-key",
            isConfigured: st.supabaseConfigured,
          };
        }
        export function getServerSupabaseEnv() {
          const st = globalThis.__OTZ_P43_STATE__;
          return {
            url: "http://127.0.0.1:54321",
            serviceRoleKey: "mock-service-role-key",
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
          const cleanEmail = typeof user?.email === "string" ? user.email.trim().toLowerCase() : "";
          if (cleanEmail && cleanEmail.includes("@")) parts.push(col + '.eq."' + cleanEmail + '"');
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
          get: (t, fn = () => true) => (globalThis.__OTZ_P43_STATE__.fileDb[t] || []).filter(fn),
          find: (t, k, v) => (globalThis.__OTZ_P43_STATE__.fileDb[t] || []).find((x) => x[k] === v),
          insert: (t, rec) => {
            const st = globalThis.__OTZ_P43_STATE__;
            if (!st.fileDb[t]) st.fileDb[t] = [];
            const row = { id: rec.id || (t + "-" + (st.fileDb[t].length + 1)), ...structuredClone(rec) };
            st.fileDb[t].push(row);
            return row;
          },
          update: (t, k, v, u) => {
            const st = globalThis.__OTZ_P43_STATE__;
            const list = st.fileDb[t] || [];
            let out = null;
            st.fileDb[t] = list.map((x) => (x[k] === v ? (out = { ...x, ...u }) : x));
            return out;
          },
          delete: (t, k, v) => {
            const st = globalThis.__OTZ_P43_STATE__;
            const list = st.fileDb[t] || [];
            st.fileDb[t] = list.filter((x) => x[k] !== v);
            return true;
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
        function getSt() { return globalThis.__OTZ_P43_STATE__; }

        function makeQuery(table) {
          const st = getSt();
          const filters = [];
          let insertRows = null;
          let upsertRows = null;
          let upsertOpts = null;
          let updateData = null;

          function applyFilters(rows) {
            return rows.filter((row) =>
              filters.every((f) => (f.op === "is" ? row[f.col] === f.val : row[f.col] === f.val))
            );
          }

          const chain = {
            select: () => chain,
            eq: (col, val) => { filters.push({ op: "eq", col, val }); return chain; },
            is: (col, val) => { filters.push({ op: "is", col, val }); return chain; },
            in: () => chain,
            order: () => chain,
            limit: () => chain,
            insert: (rows) => { insertRows = rows; return chain; },
            upsert: (rows, opts) => { upsertRows = rows; upsertOpts = opts; return chain; },
            update: (u) => { updateData = u; return chain; },
            maybeSingle: async () => {
              if (table === "profiles" && st.failProfilesQuery) {
                return { data: null, error: structuredClone(st.failProfilesQuery) };
              }
              if (table === "audit_logs" && insertRows && st.failAuditInsert) {
                return { data: null, error: { message: "Simulated audit_logs failure" } };
              }
              if (insertRows) {
                const row = structuredClone(insertRows[0]);
                st[table].push(row);
                return { data: structuredClone(row), error: null };
              }
              if (updateData) {
                const matched = applyFilters(st[table]);
                if (!matched.length) return { data: null, error: null };
                Object.assign(matched[0], structuredClone(updateData));
                return { data: structuredClone(matched[0]), error: null };
              }
              const matched = applyFilters(st[table]);
              return { data: matched[0] ? structuredClone(matched[0]) : null, error: null };
            },
            single: async () => {
              if (table === "profiles" && st.failProfilesQuery) {
                return { data: null, error: structuredClone(st.failProfilesQuery) };
              }
              if (table === "audit_logs" && insertRows && st.failAuditInsert) {
                return { data: null, error: { message: "Simulated audit_logs failure" } };
              }
              if (insertRows) {
                const row = structuredClone(insertRows[0]);
                st[table].push(row);
                return { data: structuredClone(row), error: null };
              }
              if (updateData) {
                const matched = applyFilters(st[table]);
                if (!matched.length) return { data: null, error: { message: "Not found" } };
                Object.assign(matched[0], structuredClone(updateData));
                return { data: structuredClone(matched[0]), error: null };
              }
              const matched = applyFilters(st[table]);
              return { data: matched[0] ? structuredClone(matched[0]) : null, error: null };
            },
            then: (resolve) => {
              if (table === "profiles" && !insertRows && !updateData && !upsertRows && st.failProfilesQuery) {
                return resolve({ data: null, error: structuredClone(st.failProfilesQuery) });
              }
              if (table === "audit_logs" && !insertRows && !updateData && !upsertRows && st.failAuditQuery) {
                return resolve({ data: null, error: structuredClone(st.failAuditQuery) });
              }
              if (table === "audit_logs" && insertRows && st.failAuditInsert) {
                return resolve({ data: null, error: { message: "Simulated audit_logs failure" } });
              }
              if (upsertRows) {
                const row = structuredClone(upsertRows[0]);
                const existingIdx = st[table].findIndex((r) => r.id === row.id);
                if (existingIdx !== -1) {
                  if (!upsertOpts?.ignoreDuplicates) {
                    st[table][existingIdx] = { ...st[table][existingIdx], ...row };
                  }
                } else {
                  st[table].push(row);
                }
                return resolve({ data: [row], error: null });
              }
              if (insertRows) {
                const created = structuredClone(insertRows);
                st[table].push(...created);
                return resolve({ data: created, error: null });
              }
              if (updateData) {
                const matched = applyFilters(st[table]);
                for (const m of matched) Object.assign(m, structuredClone(updateData));
                return resolve({ data: structuredClone(matched), error: null });
              }
              return resolve({ data: structuredClone(applyFilters(st[table])), error: null });
            },
          };
          return chain;
        }

        function makeClient(clientType) {
          const st = getSt();
          return {
            auth: {
              getUser: async (token) => {
                const u = st.tokens[token];
                if (!u) return { data: { user: null }, error: { message: "Invalid token" } };
                return { data: { user: structuredClone(u) }, error: null };
              },
              signInWithPassword: async ({ email, password }) => {
                st.calls.push({ kind: "signInWithPassword", clientType, email });
                const entry = st.authCredentials[email.toLowerCase()];
                if (!entry || entry.password !== password) {
                  return { data: { user: null, session: null }, error: { message: "Invalid login credentials" } };
                }
                return {
                  data: {
                    user: structuredClone(entry.user),
                    session: {
                      access_token: entry.token,
                      expires_at: Math.floor(Date.now() / 1000) + 3600,
                    },
                  },
                  error: null,
                };
              },
              signUp: async ({ email, password, options }) => {
                st.calls.push({ kind: "signUp", clientType, email, options: structuredClone(options) });
                const id = "99999999-9999-4999-8999-" + String(++st.seq).padStart(12, "0");
                const token = "tok-signup-" + st.seq;
                const sbUser = {
                  id,
                  email: email.toLowerCase(),
                  email_confirmed_at: new Date().toISOString(),
                  app_metadata: {},
                  user_metadata: structuredClone(options?.data || {}),
                };
                st.tokens[token] = sbUser;
                st.authCredentials[email.toLowerCase()] = { password, user: sbUser, token };
                return {
                  data: {
                    user: structuredClone(sbUser),
                    session: {
                      access_token: token,
                      expires_at: Math.floor(Date.now() / 1000) + 3600,
                    },
                  },
                  error: null,
                };
              },
              exchangeCodeForSession: async (code) => {
                const oauthUser = st.oauthCodes[code];
                if (!oauthUser) return { data: null, error: { message: "Invalid code" } };
                const token = "tok-oauth-" + (++st.seq);
                st.tokens[token] = oauthUser;
                return {
                  data: {
                    user: structuredClone(oauthUser),
                    session: { access_token: token },
                  },
                  error: null,
                };
              },
              admin: {
                createUser: async () => ({ data: null, error: { message: "Not used" } }),
                updateUserById: async (id, attrs) => {
                  st.calls.push({ kind: "updateUserById", clientType, id, attrs: structuredClone(attrs) });
                  for (const tok of Object.keys(st.tokens)) {
                    if (st.tokens[tok]?.id === id) {
                      st.tokens[tok] = {
                        ...st.tokens[tok],
                        app_metadata: { ...(st.tokens[tok].app_metadata || {}), ...(attrs.app_metadata || {}) },
                      };
                    }
                  }
                  for (const emailKey of Object.keys(st.authCredentials)) {
                    const entry = st.authCredentials[emailKey];
                    if (entry?.user?.id === id) {
                      entry.user = {
                        ...entry.user,
                        app_metadata: { ...(entry.user.app_metadata || {}), ...(attrs.app_metadata || {}) },
                      };
                      return { data: { user: structuredClone(entry.user) }, error: null };
                    }
                  }
                  return { data: null, error: { message: "User not found" } };
                },
              },
            },
            from: (table) => makeQuery(table),
            rpc: async (fnName, args) => {
              st.calls.push({ kind: "rpc", clientType, fnName });
              if (fnName === "otz_create_listing_with_audit") {
                const row = { ...structuredClone(args.p_listing), state: "submitted", verified: false };
                st.listings.push(row);
                st.audit_logs.push({ actor_id: args.p_actor_id, action: "submit_host_listing", entity_id: row.id });
                return { data: structuredClone(row), error: null };
              }
              if (fnName === "otz_moderate_listing_with_audit") {
                const found = st.listings.find((l) => l.id === args.p_id);
                if (!found) return { data: null, error: { code: "P0002", message: "Listing not found" } };
                found.state = args.p_state;
                found.verified = args.p_verified;
                found.rejection_reason = args.p_rejection_reason;
                st.audit_logs.push({ actor_id: args.p_actor_id, action: args.p_action, entity_id: found.id });
                return { data: structuredClone(found), error: null };
              }
              if (fnName === "otz_toggle_account_suspension_with_audit") {
                if (clientType !== "service_role") {
                  return { data: null, error: { code: "42501", message: "Privileged service-role execution required" } };
                }
                const targetId = String(args?.p_target_id || "").trim();
                const actorId = String(args?.p_actor_id || "").trim();
                const actorRole = String(args?.p_actor_role || "").trim().toLowerCase();
                if (!targetId || !actorId) {
                  return { data: null, error: { code: "22023", message: "Target and actor IDs are required." } };
                }
                if (!["admin", "ops"].includes(actorRole)) {
                  return { data: null, error: { code: "42501", message: "Only trusted admin or ops accounts can toggle suspension." } };
                }
                if (targetId.toLowerCase() === actorId.toLowerCase()) {
                  return { data: null, error: { code: "22023", message: "Cannot suspend your own active administrator account." } };
                }
                const targetProfile = st.profiles.find((p) => p.id === targetId);
                if (!targetProfile) {
                  return { data: null, error: { code: "P0002", message: "Account not found." } };
                }
                const authUser = Object.values(st.tokens).find((u) => u?.id === targetId);
                const authAppRole = String(authUser?.app_metadata?.role || "").trim().toLowerCase();
                const targetRole = String(targetProfile.role || "brand").trim().toLowerCase();
                if ((targetRole === "admin" || authAppRole === "admin") && actorRole !== "admin") {
                  return { data: null, error: { code: "42501", message: "Only administrators may suspend or restore administrator accounts." } };
                }
                const existingMeta =
                  targetProfile.metadata && typeof targetProfile.metadata === "object" && !Array.isArray(targetProfile.metadata)
                    ? structuredClone(targetProfile.metadata)
                    : {};
                const prevState = String(existingMeta.account_state || "verified").trim().toLowerCase() || "verified";
                const hasDeletionTs =
                  typeof existingMeta.deletion_requested_at === "string"
                    ? existingMeta.deletion_requested_at.trim().length > 0
                    : Boolean(existingMeta.deletion_requested_at);
                const NON_RESTORABLE_STATES = new Set([
                  "deletion_requested",
                  "deleted",
                  "disabled",
                  "banned",
                  "deactivated",
                ]);
                if (NON_RESTORABLE_STATES.has(prevState) || hasDeletionTs) {
                  return {
                    data: null,
                    error: {
                      code: "22023",
                      message: "Cannot suspend or restore an account in non-restorable state '" + prevState + "' or with an active deletion request.",
                    },
                  };
                }
                const nextState = prevState === "suspended" ? "verified" : "suspended";
                const auditAction = nextState === "suspended" ? "suspend_account" : "restore_account";
                if (st.failAuditInsert) {
                  // Transactional RPC: rollback before either profiles or audit_logs persists
                  return { data: null, error: { code: "P0001", message: "Simulated audit_logs failure (transaction rolled back)" } };
                }
                const nowIso = new Date().toISOString();
                const patchMeta =
                  nextState === "suspended"
                    ? { account_state: "suspended", suspended_at: nowIso, suspended_by: actorId }
                    : { account_state: "verified", restored_at: nowIso, restored_by: actorId };
                targetProfile.metadata = { ...existingMeta, ...patchMeta };
                const auditId = "aud-sim-" + (++st.seq);
                st.audit_logs.push({
                  id: auditId,
                  actor_id: actorId,
                  action: auditAction,
                  entity: "accounts",
                  entity_id: targetId,
                  before: { state: prevState, role: targetRole },
                  after: { state: nextState, role: targetRole },
                  metadata: { actor_role: actorRole },
                  timestamp: nowIso,
                  created_at: nowIso,
                });
                return {
                  data: {
                    id: targetId,
                    role: targetRole,
                    previous_state: prevState,
                    state: nextState,
                    metadata: structuredClone(targetProfile.metadata),
                    audit_id: auditId,
                  },
                  error: null,
                };
              }
              if (fnName === "otz_request_account_deletion_with_audit") {
                if (clientType !== "service_role") {
                  return { data: null, error: { code: "42501", message: "Privileged service-role execution required" } };
                }
                const userId = String(args?.p_user_id || "").trim();
                if (!userId) {
                  return { data: null, error: { code: "22023", message: "User ID is required." } };
                }
                const targetProfile = st.profiles.find((p) => p.id === userId);
                if (!targetProfile) {
                  return { data: null, error: { code: "P0002", message: "Account not found." } };
                }
                if (st.failAuditInsert) {
                  return { data: null, error: { code: "P0001", message: "Simulated audit_logs failure (transaction rolled back)" } };
                }
                const existingMeta =
                  targetProfile.metadata && typeof targetProfile.metadata === "object" && !Array.isArray(targetProfile.metadata)
                    ? structuredClone(targetProfile.metadata)
                    : {};
                const prevState = String(existingMeta.account_state || "verified").trim().toLowerCase() || "verified";
                const nowIso = new Date().toISOString();
                targetProfile.metadata = {
                  ...existingMeta,
                  account_state: "deletion_requested",
                  deletion_requested_at: nowIso,
                };
                const auditId = "aud-del-" + (++st.seq);
                st.audit_logs.push({
                  id: auditId,
                  actor_id: userId,
                  action: "request_account_deletion",
                  entity: "accounts",
                  entity_id: userId,
                  before: { state: prevState },
                  after: { state: "deletion_requested", deletion_requested_at: nowIso },
                  metadata: {},
                  timestamp: nowIso,
                  created_at: nowIso,
                });
                return {
                  data: {
                    id: userId,
                    state: "deletion_requested",
                    deletion_requested_at: nowIso,
                    metadata: structuredClone(targetProfile.metadata),
                    audit_id: auditId,
                  },
                  error: null,
                };
              }
              return { data: null, error: { message: "Unexpected RPC" } };
            },
          };
        }

        export const isServerSupabaseConfigured = () => getSt().supabaseConfigured;
        export const getSupabaseServer = () => makeClient("service_role");
        export const getSupabasePublicServer = () => makeClient("anon");
      \`,
    };
  }

  return nextLoad(url, context);
}
`;

register("data:text/javascript," + encodeURIComponent(loaderHookSource), import.meta.url);

const USER_META_ADMIN_UUID = "11111111-1111-4111-8111-111111111111";
const PROFILE_ADMIN_UUID = "22222222-2222-4222-8222-222222222222";
const PROFILE_OPS_UUID = "33333333-3333-4333-8333-333333333333";
const HOST_UUID = "44444444-4444-4444-8444-444444444444";
const BRAND_UUID = "55555555-5555-4555-8555-555555555555";
const REAL_ADMIN_UUID = "66666666-6666-4666-8666-666666666666";
const REAL_OPS_UUID = "77777777-7777-4777-8777-777777777777";
const UNCONFIRMED_ADMIN_UUID = "88888888-8888-4888-8888-888888888888";
const UNCONFIRMED_OPS_UUID = "88888888-8888-4888-8888-888888888889";
const SUSPENDED_UUID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DELETED_UUID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const SELF_REG_ADMIN_EMAIL_UUID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const UNCONFIRMED_CONFIG_ADMIN_UUID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const OAUTH_ADMIN_ATTEMPT_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OAUTH_HOST_UUID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function resetState() {
  const confirmedAt = new Date().toISOString();

  const users = {
    tokUserMetaAdmin: {
      id: USER_META_ADMIN_UUID,
      email: "usermeta-admin@test.local",
      email_confirmed_at: confirmedAt,
      app_metadata: {},
      user_metadata: { role: "admin", full_name: "Meta Spoofer" },
    },
    tokProfileAdmin: {
      id: PROFILE_ADMIN_UUID,
      email: "profile-admin@test.local",
      email_confirmed_at: confirmedAt,
      app_metadata: {},
      user_metadata: { role: "brand", full_name: "Profile Spoofer" },
    },
    tokProfileOps: {
      id: PROFILE_OPS_UUID,
      email: "profile-ops@test.local",
      email_confirmed_at: confirmedAt,
      app_metadata: {},
      user_metadata: { role: "brand", full_name: "Profile Ops Spoofer" },
    },
    tokHost: {
      id: HOST_UUID,
      email: "host@test.local",
      email_confirmed_at: confirmedAt,
      app_metadata: {},
      user_metadata: { role: "host", full_name: "Verified Host", company: "Host Co" },
    },
    tokBrand: {
      id: BRAND_UUID,
      email: "brand@test.local",
      email_confirmed_at: confirmedAt,
      app_metadata: {},
      user_metadata: { role: "brand", full_name: "Verified Brand", company: "Brand Co" },
    },
    tokRealAdmin: {
      id: REAL_ADMIN_UUID,
      email: "trusted-admin@test.local",
      email_confirmed_at: confirmedAt,
      app_metadata: { role: "admin" },
      user_metadata: { full_name: "Trusted Admin" },
    },
    tokRealOps: {
      id: REAL_OPS_UUID,
      email: "trusted-ops@test.local",
      email_confirmed_at: confirmedAt,
      app_metadata: { role: "ops" },
      user_metadata: { full_name: "Trusted Ops" },
    },
    tokUnconfirmedAdmin: {
      id: UNCONFIRMED_ADMIN_UUID,
      email: "unconfirmed-app-admin@test.local",
      email_confirmed_at: null,
      confirmed_at: null,
      app_metadata: { role: "admin" },
      user_metadata: { full_name: "Unconfirmed Admin" },
    },
    tokUnconfirmedOps: {
      id: UNCONFIRMED_OPS_UUID,
      email: "unconfirmed-app-ops@test.local",
      email_confirmed_at: null,
      confirmed_at: null,
      app_metadata: { role: "ops" },
      user_metadata: { full_name: "Unconfirmed Ops" },
    },
    tokSuspended: {
      id: SUSPENDED_UUID,
      email: "suspended@test.local",
      email_confirmed_at: confirmedAt,
      app_metadata: {},
      user_metadata: { role: "brand", full_name: "Suspended User" },
    },
    tokDeleted: {
      id: DELETED_UUID,
      email: "deleted@test.local",
      email_confirmed_at: confirmedAt,
      app_metadata: {},
      user_metadata: { role: "brand", full_name: "Deleted User" },
    },
    tokSelfRegAdminEmail: {
      id: SELF_REG_ADMIN_EMAIL_UUID,
      email: "ops-configured-admin@test.local",
      email_confirmed_at: confirmedAt,
      app_metadata: { provider: "email" }, // Missing app_metadata.role = 'admin'!
      user_metadata: { full_name: "Self Registered Attacker" },
    },
  };

  globalThis.__OTZ_P43_STATE__ = {
    isProduction: true,
    supabaseConfigured: true,
    failAuditInsert: false,
    failProfilesQuery: null,
    failAuditQuery: null,
    authSecret: "phase4-3-test-auth-secret-32-chars",
    adminEmail: "ops-configured-admin@test.local",
    adminPassword: "StrongTestAdminPassword!9",
    seq: 10,
    requestCookies: {},
    setCookies: [],
    calls: [],
    tokens: { ...users },
    authCredentials: {
      "usermeta-admin@test.local": { password: "pw", user: users.tokUserMetaAdmin, token: "tokUserMetaAdmin" },
      "profile-admin@test.local": { password: "pw", user: users.tokProfileAdmin, token: "tokProfileAdmin" },
      "host@test.local": { password: "pw", user: users.tokHost, token: "tokHost" },
      "brand@test.local": { password: "pw", user: users.tokBrand, token: "tokBrand" },
      "trusted-admin@test.local": { password: "pw", user: users.tokRealAdmin, token: "tokRealAdmin" },
      "trusted-ops@test.local": { password: "pw", user: users.tokRealOps, token: "tokRealOps" },
      "suspended@test.local": { password: "pw", user: users.tokSuspended, token: "tokSuspended" },
      "deleted@test.local": { password: "pw", user: users.tokDeleted, token: "tokDeleted" },
      "ops-configured-admin@test.local": {
        password: "attacker-password",
        user: users.tokSelfRegAdminEmail,
        token: "tokSelfRegAdminEmail",
      },
    },
    oauthCodes: {
      "code-admin-spoof": {
        id: OAUTH_ADMIN_ATTEMPT_UUID,
        email: "oauth-spoof@test.local",
        email_confirmed_at: confirmedAt,
        app_metadata: {},
        user_metadata: { role: "admin", full_name: "OAuth Admin Spoof" },
      },
      "code-host": {
        id: OAUTH_HOST_UUID,
        email: "oauth-host@test.local",
        email_confirmed_at: confirmedAt,
        app_metadata: {},
        user_metadata: { role: "host", full_name: "OAuth Host" },
      },
      "code-oauth-admin-email-unclaimed": {
        id: UNCONFIRMED_CONFIG_ADMIN_UUID,
        email: "ops-configured-admin@test.local",
        email_confirmed_at: confirmedAt,
        app_metadata: { provider: "google" },
        user_metadata: { full_name: "OAuth Admin Email Attempt" },
      },
      "code-oauth-suspended": {
        id: SUSPENDED_UUID,
        email: "suspended@test.local",
        email_confirmed_at: confirmedAt,
        app_metadata: {},
        user_metadata: { full_name: "Suspended User" },
      },
    },
    profiles: [
      { id: USER_META_ADMIN_UUID, email: "usermeta-admin@test.local", role: "brand", full_name: "Meta Spoofer", metadata: {} },
      { id: PROFILE_ADMIN_UUID, email: "profile-admin@test.local", role: "admin", full_name: "Profile Spoofer", metadata: {} },
      { id: PROFILE_OPS_UUID, email: "profile-ops@test.local", role: "ops", full_name: "Profile Ops Spoofer", metadata: {} },
      { id: HOST_UUID, email: "host@test.local", role: "host", full_name: "Verified Host", company: "Host Co", metadata: {} },
      { id: BRAND_UUID, email: "brand@test.local", role: "brand", full_name: "Verified Brand", company: "Brand Co", metadata: {} },
      { id: REAL_ADMIN_UUID, email: "trusted-admin@test.local", role: "admin", full_name: "Trusted Admin", metadata: {} },
      { id: REAL_OPS_UUID, email: "trusted-ops@test.local", role: "ops", full_name: "Trusted Ops", metadata: {} },
      {
        id: SUSPENDED_UUID,
        email: "suspended@test.local",
        role: "brand",
        full_name: "Suspended User",
        metadata: { account_state: "suspended" },
      },
      {
        id: DELETED_UUID,
        email: "deleted@test.local",
        role: "brand",
        full_name: "Deleted User",
        metadata: { account_state: "deletion_requested", deletion_requested_at: confirmedAt },
      },
    ],
    admin_sessions: [],
    listings: [
      {
        id: "lst-pending-1",
        owner_account_id: HOST_UUID,
        owner_user_id: HOST_UUID,
        media_type: "OOH",
        title: "Pending Listing",
        parent_network: "Net",
        geography: ["Mumbai"],
        niche_tags: ["FMCG"],
        language: ["English"],
        formats: ["Billboard"],
        visibility_metric: "100K",
        reach_source: "IRS",
        price_band: "₹10K - ₹50K",
        raw_price: 25000,
        sponsorship_tiers: [],
        state: "submitted",
        verified: false,
        is_otz_original: false,
        rejection_reason: null,
        metadata: {},
      },
      {
        id: "AD-001",
        owner_account_id: "acc-ops-1",
        owner_user_id: null,
        media_type: "Print",
        title: "Published Ad 001",
        parent_network: "TOI",
        geography: ["Delhi"],
        niche_tags: ["FMCG"],
        language: ["English"],
        formats: ["Full Page"],
        visibility_metric: "1M",
        reach_source: "ABC",
        price_band: "₹2L - ₹10L",
        raw_price: 500000,
        sponsorship_tiers: [],
        state: "published",
        verified: true,
        is_otz_original: false,
        rejection_reason: null,
        metadata: {},
      },
    ],
    audit_logs: [],
    fileDb: {
      accounts: [{ id: "acc-dev-1", role: "brand", state: "verified" }],
      users: [{ id: "usr-dev-1", account_id: "acc-dev-1", role: "brand", email: "dev@test.local" }],
      sessions: [{ user_id: "usr-dev-1", token: "forged-filedb-session-tok", expires_at: "2099-01-01T00:00:00Z" }],
      listings: [],
      audit_logs: [],
    },
  };
}

resetState();

const serverAuth = await import("@/lib/serverAuth");
const authRoute = await import("@/app/api/auth/route");
const callbackRoute = await import("@/app/auth/callback/route");
const adminRoute = await import("@/app/api/admin/route");
const listingsRoute = await import("@/app/api/listings/route");
const submitRoute = await import("@/app/api/listings/submit/route");
const profileRoute = await import("@/app/api/profile/route");

function makeJsonReq(url, body, token = null, method = "POST", cookieStr = null) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (cookieStr) headers.cookie = cookieStr;
  return new Request(url, { method, headers, body: JSON.stringify(body) });
}

function makeGetReq(url, token = null, cookieStr = null) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (cookieStr) headers.cookie = cookieStr;
  return new Request(url, { method: "GET", headers });
}

test("1. user_metadata.role = 'admin' without trusted claim is never granted admin", async () => {
  resetState();
  const sessionUser = await serverAuth.verifySessionToken("tokUserMetaAdmin");
  assert.equal(sessionUser.role, "brand");
  assert.equal(serverAuth.isAdminOrOps(sessionUser), false);

  const scopeRes = await listingsRoute.GET(
    makeGetReq("http://localhost/api/listings?scope=admin", "tokUserMetaAdmin")
  );
  assert.equal(scopeRes.status, 403);

  const adminRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "publish-listing", id: "lst-pending-1" },
      "tokUserMetaAdmin"
    )
  );
  assert.equal(adminRes.status, 403);
});

test("2. profiles.role = 'admin' or 'ops' without trusted claim is never granted admin/ops", async () => {
  resetState();
  assert.equal((await serverAuth.verifySessionToken("tokProfileAdmin")).role, "brand");
  assert.equal((await serverAuth.verifySessionToken("tokProfileOps")).role, "brand");

  const loginRes = await authRoute.POST(
    makeJsonReq("http://localhost/api/auth", {
      action: "login-password",
      email: "profile-admin@test.local",
      password: "pw",
    })
  );
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.body.user.role, "brand");

  const scopeRes = await listingsRoute.GET(
    makeGetReq("http://localhost/api/listings?scope=admin", "tokProfileAdmin")
  );
  assert.equal(scopeRes.status, 403);
});

test("3. Normal host cannot access admin APIs", async () => {
  resetState();
  const scopeRes = await listingsRoute.GET(
    makeGetReq("http://localhost/api/listings?scope=admin", "tokHost")
  );
  assert.equal(scopeRes.status, 403);

  const adminRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "publish-listing", id: "lst-pending-1" },
      "tokHost"
    )
  );
  assert.equal(adminRes.status, 403);
});

test("4. Normal brand cannot access admin or host APIs", async () => {
  resetState();
  const scopeRes = await listingsRoute.GET(
    makeGetReq("http://localhost/api/listings?scope=admin", "tokBrand")
  );
  assert.equal(scopeRes.status, 403);

  const adminRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "publish-listing", id: "lst-pending-1" },
      "tokBrand"
    )
  );
  assert.equal(adminRes.status, 403);

  const submitRes = await submitRoute.POST(
    makeJsonReq("http://localhost/api/listings/submit", { title: "Denied Brand" }, "tokBrand")
  );
  assert.equal(submitRes.status, 403);
});

test("5. Confirmed app_metadata.role = 'admin' retains access; unconfirmed admin/ops and unclaimed ADMIN_EMAIL are blocked", async () => {
  resetState();

  // Unconfirmed app_metadata admin/ops cannot access admin routes
  assert.equal((await serverAuth.verifySessionToken("tokUnconfirmedAdmin")).role, "brand");
  assert.equal((await serverAuth.verifySessionToken("tokUnconfirmedOps")).role, "brand");
  for (const tok of ["tokUnconfirmedAdmin", "tokUnconfirmedOps"]) {
    const scopeRes = await listingsRoute.GET(makeGetReq("http://localhost/api/listings?scope=admin", tok));
    assert.equal(scopeRes.status, 403);
    const modRes = await adminRoute.POST(
      makeJsonReq("http://localhost/api/admin", { action: "publish-listing", id: "lst-pending-1" }, tok)
    );
    assert.equal(modRes.status, 403);
  }

  // Self-registered ADMIN_EMAIL (even with email_confirmed_at set!) lacking app_metadata.role='admin' is rejected
  assert.equal(await serverAuth.verifySessionToken("tokSelfRegAdminEmail"), null);
  const attackerLogin = await authRoute.POST(
    makeJsonReq("http://localhost/api/auth", {
      action: "login-password",
      email: "ops-configured-admin@test.local",
      password: "attacker-password",
    })
  );
  assert.equal(attackerLogin.status, 401);

  // Valid ADMIN_EMAIL + ADMIN_PASSWORD login auto-seals app_metadata.role = 'admin'
  globalThis.__OTZ_P43_STATE__.authCredentials["ops-configured-admin@test.local"].password =
    "StrongTestAdminPassword!9";
  const validConfigLogin = await authRoute.POST(
    makeJsonReq("http://localhost/api/auth", {
      action: "login-password",
      email: "ops-configured-admin@test.local",
      password: "StrongTestAdminPassword!9",
    })
  );
  assert.equal(validConfigLogin.status, 200);
  assert.equal(validConfigLogin.body.user.role, "admin");
  assert.equal((await serverAuth.verifySessionToken("tokSelfRegAdminEmail")).role, "admin");

  // Confirmed app_metadata.role='admin'
  const modRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "publish-listing", id: "lst-pending-1" },
      "tokRealAdmin"
    )
  );
  assert.equal(modRes.status, 200);
  assert.equal(globalThis.__OTZ_P43_STATE__.listings[0].state, "published");
});

test("6. Valid ops account retains ops permissions across session endpoints and cannot use host submit", async () => {
  resetState();

  const getAuthRes = await authRoute.GET(makeGetReq("http://localhost/api/auth", "tokRealOps"));
  assert.equal(getAuthRes.status, 200);
  assert.equal(getAuthRes.body.user.role, "ops");

  const sessionRes = await authRoute.POST(
    makeJsonReq("http://localhost/api/auth", { action: "get-session" }, "tokRealOps")
  );
  assert.equal(sessionRes.status, 200);
  assert.equal(sessionRes.body.user.role, "ops");

  const scopeRes = await listingsRoute.GET(
    makeGetReq("http://localhost/api/listings?scope=admin", "tokRealOps")
  );
  assert.equal(scopeRes.status, 200);

  const submitRes = await submitRoute.POST(
    makeJsonReq("http://localhost/api/listings/submit", { title: "Denied For Ops" }, "tokRealOps")
  );
  assert.equal(submitRes.status, 403);
});

test("7. Public signup rejects/sanitizes admin, ops, padded roles, unexpected roles, and ADMIN_EMAIL", async () => {
  resetState();

  for (const [idx, requestedRole, expectedRole] of [
    [1, "admin", "brand"],
    [2, "ops", "brand"],
    [3, "  admin  ", "brand"],
    [4, "  ops ", "brand"],
    [5, "superuser", "brand"],
    [6, null, "brand"],
    [7, 123, "brand"],
    [8, " HOST ", "host"],
  ]) {
    const email = `signup-case-${idx}@test.local`;
    const res = await authRoute.POST(
      makeJsonReq("http://localhost/api/auth", {
        action: "signup",
        name: `User ${idx}`,
        email,
        password: "Password123!",
        role: requestedRole,
      })
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.user.role, expectedRole);
    const prof = globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.email === email);
    assert.equal(prof.role, expectedRole);
  }

  const adminEmailSignup = await authRoute.POST(
    makeJsonReq("http://localhost/api/auth", {
      action: "signup",
      name: "Admin Squat",
      email: "OPS-CONFIGURED-ADMIN@test.local",
      password: "Password123!",
      role: "host",
    })
  );
  assert.equal(adminEmailSignup.status, 403);
});

test("8. OAuth callback blocks unclaimed ADMIN_EMAIL, restricted accounts, and user_metadata elevation", async () => {
  resetState();

  const spoofRes = await callbackRoute.GET(makeGetReq("http://localhost/auth/callback?code=code-admin-spoof"));
  assert.equal(spoofRes.status, 307);
  assert.equal(
    globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.id === OAUTH_ADMIN_ATTEMPT_UUID).role,
    "brand"
  );

  const hostRes = await callbackRoute.GET(makeGetReq("http://localhost/auth/callback?code=code-host"));
  assert.equal(hostRes.status, 307);
  assert.equal(globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.id === OAUTH_HOST_UUID).role, "host");

  const unclaimedAdminRes = await callbackRoute.GET(
    makeGetReq("http://localhost/auth/callback?code=code-oauth-admin-email-unclaimed")
  );
  assert.equal(unclaimedAdminRes.status, 307);
  assert.match(unclaimedAdminRes.location, /error=admin_claim_required/);

  const suspendedRes = await callbackRoute.GET(
    makeGetReq("http://localhost/auth/callback?code=code-oauth-suspended")
  );
  assert.equal(suspendedRes.status, 307);
  assert.match(suspendedRes.location, /error=account_unavailable/);
});

test("9. Profile update ignores attempts to tamper id, email, role, or account status", async () => {
  resetState();

  const updateRes = await profileRoute.POST(
    makeJsonReq(
      "http://localhost/api/profile",
      {
        action: "update-profile",
        id: REAL_ADMIN_UUID,
        email: "ops-configured-admin@test.local",
        role: "admin",
        state: "verified",
        account_state: "verified",
        metadata: { account_state: "verified", role: "admin" },
        full_name: "Updated Brand Name",
        company: "Updated Co",
      },
      "tokBrand"
    )
  );
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.body.user.role, "brand");
  assert.equal(updateRes.body.profile.id, BRAND_UUID);
  assert.equal(updateRes.body.profile.email, "brand@test.local");
  assert.equal(updateRes.body.profile.role, "brand");
  assert.equal(updateRes.body.profile.full_name, "Updated Brand Name");
  assert.deepEqual(updateRes.body.profile.metadata, {});

  // sync-profile cannot elevate role via body either
  const syncRes = await authRoute.POST(
    makeJsonReq("http://localhost/api/auth", { action: "sync-profile", role: "admin" }, "tokBrand")
  );
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.body.user.role, "brand");
});

test("10. Suspended and deletion-requested sessions are rejected across auth and API routes", async () => {
  resetState();

  assert.equal(await serverAuth.verifySessionToken("tokSuspended"), null);
  assert.equal(await serverAuth.verifySessionToken("tokDeleted"), null);

  const suspLogin = await authRoute.POST(
    makeJsonReq("http://localhost/api/auth", {
      action: "login-password",
      email: "suspended@test.local",
      password: "pw",
    })
  );
  assert.equal(suspLogin.status, 403);

  const delLogin = await authRoute.POST(
    makeJsonReq("http://localhost/api/auth", {
      action: "login-password",
      email: "deleted@test.local",
      password: "pw",
    })
  );
  assert.equal(delLogin.status, 403);

  const profSuspended = await profileRoute.GET(
    makeGetReq("http://localhost/api/profile", "tokSuspended")
  );
  assert.equal(profSuspended.status, 401);

  // Active brand requests deletion -> existing token immediately rejected afterwards
  assert.equal((await profileRoute.GET(makeGetReq("http://localhost/api/profile", "tokBrand"))).status, 200);
  const delReq = await profileRoute.POST(
    makeJsonReq("http://localhost/api/profile", { action: "delete-account" }, "tokBrand")
  );
  assert.equal(delReq.status, 200);
  assert.equal(await serverAuth.verifySessionToken("tokBrand"), null);
  assert.equal((await profileRoute.GET(makeGetReq("http://localhost/api/profile", "tokBrand"))).status, 401);
});

test("11. Tampered/expired admin HMAC tokens and forged session cookies are rejected", async () => {
  resetState();

  const validSession = await serverAuth.createRevocableAdminSession("ops-configured-admin@test.local");
  const validToken = validSession.token;
  assert.equal((await serverAuth.verifySessionToken(validToken)).role, "admin");

  // Tampered signature
  const parts = validToken.split(".");
  const tamperedSig = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -1)}X`;
  assert.equal(await serverAuth.verifySessionToken(tamperedSig), null);

  // Tampered payload
  const forgedPayload = Buffer.from(
    JSON.stringify({
      id: "usr-admin-1",
      email: "ops-configured-admin@test.local",
      role: "admin",
      exp: Date.now() + 60000,
    })
  ).toString("base64url");
  assert.equal(await serverAuth.verifySessionToken(`otz_adm.${forgedPayload}.${parts[2]}`), null);

  // Malformed HMAC
  assert.equal(await serverAuth.verifySessionToken("otz_adm.onlytwo"), null);

  // Forged session cookies (both HMAC tamper and dev FileDb token in production)
  for (const forgedCookie of [
    `otz_session=${tamperedSig}`,
    `otz_token=forged-filedb-session-tok`,
    `otz_session=null`,
    `otz_token=undefined`,
  ]) {
    const adminRes = await adminRoute.POST(
      makeJsonReq(
        "http://localhost/api/admin",
        { action: "publish-listing", id: "lst-pending-1" },
        null,
        "POST",
        forgedCookie
      )
    );
    assert.equal(adminRes.status, 401);
  }
});

test("12. Admin toggle-suspension updates Supabase, audits atomically, rolls back on audit error, and never mutates FileDb in prod", async () => {
  resetState();

  // Cannot self-suspend
  const selfRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: REAL_ADMIN_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(selfRes.status, 400);

  // Invalid UUID rejected
  const badIdRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: "acc-dev-1" },
      "tokRealAdmin"
    )
  );
  assert.equal(badIdRes.status, 400);

  // Suspend active brand account
  const suspRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: BRAND_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(suspRes.status, 200);
  assert.equal(suspRes.body.state, "suspended");
  assert.equal(await serverAuth.verifySessionToken("tokBrand"), null);
  assert.equal(globalThis.__OTZ_P43_STATE__.audit_logs.at(-1).action, "suspend_account");
  assert.equal(globalThis.__OTZ_P43_STATE__.audit_logs.at(-1).entity_id, BRAND_UUID);

  // Restore account
  const restoreRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: BRAND_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(restoreRes.status, 200);
  assert.equal(restoreRes.body.state, "verified");
  assert.equal((await serverAuth.verifySessionToken("tokBrand")).role, "brand");
  assert.equal(globalThis.__OTZ_P43_STATE__.audit_logs.at(-1).action, "restore_account");

  // Audit log failure rolls back profile metadata state
  globalThis.__OTZ_P43_STATE__.failAuditInsert = true;
  const rollbackRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: BRAND_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(rollbackRes.status, 503);
  const brandProf = globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.id === BRAND_UUID);
  assert.equal(brandProf.metadata.account_state, "verified");
  globalThis.__OTZ_P43_STATE__.failAuditInsert = false;

  // Production with unconfigured Supabase fails closed (never touches FileDb)
  const prodAdminSession = await serverAuth.createRevocableAdminSession("ops-configured-admin@test.local");
  globalThis.__OTZ_P43_STATE__.supabaseConfigured = false;
  const prodUnconfRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: "acc-dev-1" },
      prodAdminSession.token
    )
  );
  // Fail-closed session check rejects when DB is unconfigured in production (401)
  assert.ok([401, 503].includes(prodUnconfRes.status));
  assert.equal(globalThis.__OTZ_P43_STATE__.fileDb.accounts[0].state, "verified");
});

test("13. Legitimate host and brand workflows continue working", async () => {
  resetState();

  const hostLogin = await authRoute.POST(
    makeJsonReq("http://localhost/api/auth", {
      action: "login-password",
      email: "host@test.local",
      password: "pw",
    })
  );
  assert.equal(hostLogin.status, 200);
  assert.equal(hostLogin.body.user.role, "host");

  const hostSubmit = await submitRoute.POST(
    makeJsonReq(
      "http://localhost/api/listings/submit",
      {
        title: "Valid Host Billboard",
        media_type: "OOH",
        parent_network: "Host Co",
        geography: ["Mumbai"],
        niche_tags: ["FMCG"],
        language: ["English"],
        formats: ["LED"],
        visibility_metric: "200K views",
        reach_source: "Platform Insights",
        price_band: "₹50K - ₹2L",
        raw_price: 75000,
      },
      "tokHost"
    )
  );
  assert.equal(hostSubmit.status, 200);
  assert.equal(hostSubmit.body.success, true);

  const pubListings = await listingsRoute.GET(makeGetReq("http://localhost/api/listings", "tokBrand"));
  assert.equal(pubListings.status, 200);
  assert.equal(pubListings.body.listings[0].id, "AD-001");
});

test("14. Static SQL verification of all three split Phase 4.3 migrations", () => {
  const leadSql = fs.readFileSync(
    path.join(root, "supabase", "migrations", "20261213221500_harden_auth_profiles_and_rls.sql"),
    "utf8"
  );
  const profilesSql = fs.readFileSync(
    path.join(root, "supabase", "migrations", "20261213223000_harden_profiles_role_and_rls.sql"),
    "utf8"
  );
  const enquiriesSql = fs.readFileSync(
    path.join(root, "supabase", "migrations", "20261213224500_harden_enquiries_rls.sql"),
    "utf8"
  );

  // Split isolation check: lead migration must NOT require profiles or enquiries
  assert.ok(!leadSql.includes("'profiles'"));
  assert.ok(!leadSql.includes("'enquiries'"));
  assert.ok(leadSql.includes("'brand_requests'"));
  assert.ok(leadSql.includes("'vendor_submissions'"));

  assert.ok(profilesSql.includes("to_regclass('public.profiles') IS NULL"));
  assert.ok(profilesSql.includes("NEW.email IS DISTINCT FROM OLD.email"));
  assert.ok(profilesSql.includes("'account_state'"));

  assert.ok(enquiriesSql.includes("to_regclass('public.enquiries') IS NULL"));

  // Non-empty JWT & DB email matching across all email-based SELECT policies
  for (const sql of [leadSql, enquiriesSql]) {
    assert.match(sql, /NULLIF\(lower\(trim\(COALESCE\(auth\.jwt\(\) ->> 'email', ''\)\)\), ''\) IS NOT NULL/);
    assert.match(sql, /NULLIF\(lower\(trim\(COALESCE\((?:email|user_email), ''\)\)\), ''\) IS NOT NULL/);
  }

  for (const [name, sql, expectedPolicies] of [
    ["221500", leadSql, 6],
    ["223000", profilesSql, 3],
    ["224500", enquiriesSql, 3],
  ]) {
    assert.match(sql, /BEGIN;/, `${name} missing BEGIN`);
    assert.match(sql, /COMMIT;/, `${name} missing COMMIT`);
    assert.ok(!sql.includes("adminotz@gmail.com"), `${name} hardcoded admin email`);
    assert.ok(!/CREATE POLICY[\s\S]*?user_metadata/i.test(sql), `${name} policy trusts user_metadata`);
    const drops = [...sql.matchAll(/DROP POLICY IF EXISTS\s+"([^"]+)"\s+ON\s+(public\.[a-z_]+)/g)];
    assert.equal(drops.length, expectedPolicies, `${name} unexpected DROP POLICY count`);
    for (const [, policyName, tableName] of drops) {
      assert.ok(
        sql.includes(`CREATE POLICY "${policyName}"\nON ${tableName}`) ||
          sql.includes(`CREATE POLICY "${policyName}"\r\nON ${tableName}`),
        `${name} missing replacement CREATE POLICY for ${policyName} on ${tableName}`
      );
    }
  }
});

test("15. Phase 4.4 atomic suspension RPC rules: ops vs admin, deletion_requested, concurrent metadata, rollback", async () => {
  resetState();

  const brandProf = globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.id === BRAND_UUID);
  brandProf.metadata = { custom_flag: "preserve-me", concurrent_note: 42 };

  // Brand suspension preserves unrelated metadata keys
  const suspBrandRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: BRAND_UUID },
      "tokRealOps"
    )
  );
  assert.equal(suspBrandRes.status, 200);
  assert.equal(suspBrandRes.body.state, "suspended");
  assert.equal(brandProf.metadata.custom_flag, "preserve-me");
  assert.equal(brandProf.metadata.concurrent_note, 42);
  assert.equal(
    globalThis.__OTZ_P43_STATE__.calls.some(
      (c) => c.kind === "rpc" && c.fnName === "otz_toggle_account_suspension_with_audit"
    ),
    true
  );

  // Ops CANNOT suspend or restore admin accounts
  const opsOnAdminRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: REAL_ADMIN_UUID },
      "tokRealOps"
    )
  );
  assert.equal(opsOnAdminRes.status, 403);
  const realAdminProf = globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.id === REAL_ADMIN_UUID);
  assert.equal(realAdminProf.metadata.account_state, undefined);

  // Another admin account can be suspended and restored by admin (not self)
  const OTHER_ADMIN_UUID = "99999999-8888-4777-8666-555555555555";
  globalThis.__OTZ_P43_STATE__.profiles.push({
    id: OTHER_ADMIN_UUID,
    email: "second-admin@test.local",
    role: "admin",
    full_name: "Second Admin",
    metadata: { custom_admin_flag: true },
  });
  const adminSuspAdmin = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: OTHER_ADMIN_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(adminSuspAdmin.status, 200);
  assert.equal(adminSuspAdmin.body.state, "suspended");
  const adminRestoreAdmin = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: OTHER_ADMIN_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(adminRestoreAdmin.status, 200);
  assert.equal(adminRestoreAdmin.body.state, "verified");
  const otherAdminProf = globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.id === OTHER_ADMIN_UUID);
  assert.equal(otherAdminProf.metadata.custom_admin_flag, true);
  assert.ok(otherAdminProf.metadata.restored_at);
  assert.equal(otherAdminProf.metadata.restored_by, REAL_ADMIN_UUID);

  // Deletion requested accounts cannot be suspended or cleared via suspension toggle
  const delRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: DELETED_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(delRes.status, 400);
  const delProf = globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.id === DELETED_UUID);
  assert.equal(delProf.metadata.account_state, "deletion_requested");
  assert.ok(delProf.metadata.deletion_requested_at);

  // Even if account_state isn't 'deletion_requested', non-null deletion_requested_at blocks suspension
  const PARTIAL_DEL_UUID = "99999999-7777-4666-8555-444444444444";
  globalThis.__OTZ_P43_STATE__.profiles.push({
    id: PARTIAL_DEL_UUID,
    email: "partial-del@test.local",
    role: "host",
    full_name: "Partial Del",
    metadata: { account_state: "verified", deletion_requested_at: "2026-12-13T10:00:00Z" },
  });
  const partialDelRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: PARTIAL_DEL_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(partialDelRes.status, 400);
});

test("16. Fail-closed verifySessionToken on profiles DB errors while preserving missing-profile non-privileged sessions", async () => {
  resetState();

  // Database errors (including 42P01 / PGRST205 / connection errors) on profiles lookup MUST fail closed (return null)
  for (const simulatedErr of [
    { code: "08006", message: "Connection reset by peer" },
    { code: "42P01", message: 'relation "public.profiles" does not exist' },
    { code: "PGRST205", message: "Could not find the table 'public.profiles' in the schema cache" },
  ]) {
    globalThis.__OTZ_P43_STATE__.failProfilesQuery = simulatedErr;
    assert.equal(await serverAuth.verifySessionToken("tokBrand"), null);
    assert.equal(await serverAuth.verifySessionToken("tokRealAdmin"), null);
  }
  globalThis.__OTZ_P43_STATE__.failProfilesQuery = null;

  // Missing profile row (data: null, error: null) preserves non-privileged session without trusting user_metadata
  globalThis.__OTZ_P43_STATE__.profiles = globalThis.__OTZ_P43_STATE__.profiles.filter((p) => p.id !== HOST_UUID);
  const hostSessionNoProfile = await serverAuth.verifySessionToken("tokHost");
  assert.ok(hostSessionNoProfile);
  assert.equal(hostSessionNoProfile.id, HOST_UUID);
  assert.equal(hostSessionNoProfile.role, "brand");
});

test("17. Authenticated GET /api/admin serves real profiles/audit_logs and surfaces unavailable schemas explicitly", async () => {
  resetState();

  assert.equal((await adminRoute.GET(makeGetReq("http://localhost/api/admin"))).status, 401);
  assert.equal((await adminRoute.GET(makeGetReq("http://localhost/api/admin", "tokHost"))).status, 403);

  globalThis.__OTZ_P43_STATE__.audit_logs.push({
    id: "aud-1",
    actor_id: REAL_ADMIN_UUID,
    action: "publish_listing",
    entity: "listings",
    entity_id: "AD-001",
    timestamp: new Date().toISOString(),
  });

  const okRes = await adminRoute.GET(makeGetReq("http://localhost/api/admin", "tokRealOps"));
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.accountsAvailable, true);
  assert.equal(okRes.body.auditLogsAvailable, true);
  assert.ok(okRes.body.accounts.some((a) => a.id === DELETED_UUID && a.state === "deletion_requested"));
  assert.ok(okRes.body.auditLogs.some((l) => l.id === "aud-1"));

  // Missing profiles table in Supabase reports explicit unavailable state while still returning audit logs
  const { token: adminHmacToken } = await serverAuth.createRevocableAdminSession("ops-configured-admin@test.local");
  globalThis.__OTZ_P43_STATE__.failProfilesQuery = { code: "42P01", message: 'relation "public.profiles" does not exist' };
  const partialRes = await adminRoute.GET(makeGetReq("http://localhost/api/admin", adminHmacToken));
  assert.equal(partialRes.status, 200);
  assert.equal(partialRes.body.accountsAvailable, false);
  assert.match(partialRes.body.accountsError, /profiles/i);
  assert.equal(partialRes.body.auditLogsAvailable, true);
  assert.equal(partialRes.body.accounts.length, 0);
  globalThis.__OTZ_P43_STATE__.failProfilesQuery = null;

  // Non-missing-table DB failure fails closed (401 on profile outage or 503 in admin handler)
  globalThis.__OTZ_P43_STATE__.failProfilesQuery = { code: "08000", message: "DB unavailable" };
  globalThis.__OTZ_P43_STATE__.failAuditQuery = { code: "08000", message: "DB unavailable" };
  const errRes = await adminRoute.GET(makeGetReq("http://localhost/api/admin", adminHmacToken));
  assert.ok([401, 503].includes(errRes.status));
  globalThis.__OTZ_P43_STATE__.failProfilesQuery = null;
  globalThis.__OTZ_P43_STATE__.failAuditQuery = null;
});

test("18. scripts/provision-admin-claim.mjs remote ref guard, duplicate email guard, and profiles error handling", async () => {
  const logs = [];
  const logger = { log: (m) => logs.push(m) };

  const makeMockSupabase = ({ pages, profErr = null, existingProfile = { id: "u-1" } }) => {
    const updatedCalls = [];
    return {
      updatedCalls,
      client: {
        auth: {
          admin: {
            listUsers: async ({ page }) => ({
              data: { users: pages[page - 1] || [] },
              error: null,
            }),
            updateUserById: async (id, attrs) => {
              updatedCalls.push({ id, attrs });
              return { data: { user: { id, ...attrs } }, error: null };
            },
          },
        },
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: profErr ? null : existingProfile, error: profErr }),
            }),
          }),
          update: () => ({
            eq: async () => ({ error: null }),
          }),
        }),
      },
    };
  };

  // Remote URL without --allow-remote rejected
  await assert.rejects(
    () =>
      provisionCli.runProvisionAdminClaim({
        argv: ["--email=admin@test.local", "--role=admin"],
        env: { SUPABASE_URL: "https://myprojref.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "srv" },
        createSupabaseClient: () => makeMockSupabase({ pages: [] }).client,
        logger,
      }),
    /--allow-remote/
  );

  // Missing explicit --role must NOT default to admin
  await assert.rejects(
    () =>
      provisionCli.runProvisionAdminClaim({
        argv: ["--email=admin@test.local"],
        env: { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "srv" },
        createSupabaseClient: () => makeMockSupabase({ pages: [] }).client,
        logger,
      }),
    /Usage:.*--role=admin\|ops/
  );

  // Space-separated flags (--role ops) and unknown flags rejected cleanly
  await assert.rejects(
    () =>
      provisionCli.runProvisionAdminClaim({
        argv: ["--email=admin@test.local", "--role", "ops"],
        env: { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "srv" },
        createSupabaseClient: () => makeMockSupabase({ pages: [] }).client,
        logger,
      }),
    /--key=value/
  );
  await assert.rejects(
    () =>
      provisionCli.runProvisionAdminClaim({
        argv: ["--email=admin@test.local", "--role=ops", "--bogus=true"],
        env: { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "srv" },
        createSupabaseClient: () => makeMockSupabase({ pages: [] }).client,
        logger,
      }),
    /Unrecognized or malformed/
  );
  await assert.rejects(
    () =>
      provisionCli.runProvisionAdminClaim({
        argv: ["--email=admin@test.local", "--role=superadmin"],
        env: { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "srv" },
        createSupabaseClient: () => makeMockSupabase({ pages: [] }).client,
        logger,
      }),
    /Unsupported privileged role/
  );

  // Non-HTTPS remote URL rejected
  await assert.rejects(
    () =>
      provisionCli.runProvisionAdminClaim({
        argv: [
          "--email=admin@test.local",
          "--role=admin",
          "--allow-remote",
          "--expected-project-ref=myprojref",
        ],
        env: { SUPABASE_URL: "http://myprojref.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "srv" },
        createSupabaseClient: () => makeMockSupabase({ pages: [] }).client,
        logger,
      }),
    /HTTPS is required/i
  );

  // --allow-remote without --expected-project-ref rejected
  await assert.rejects(
    () =>
      provisionCli.runProvisionAdminClaim({
        argv: ["--email=admin@test.local", "--role=admin", "--allow-remote"],
        env: { SUPABASE_URL: "https://myprojref.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "srv" },
        createSupabaseClient: () => makeMockSupabase({ pages: [] }).client,
        logger,
      }),
    /--expected-project-ref/
  );

  // Mismatched project ref rejected
  await assert.rejects(
    () =>
      provisionCli.runProvisionAdminClaim({
        argv: [
          "--email=admin@test.local",
          "--role=admin",
          "--allow-remote",
          "--expected-project-ref=otherref",
        ],
        env: { SUPABASE_URL: "https://myprojref.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "srv" },
        createSupabaseClient: () => makeMockSupabase({ pages: [] }).client,
        logger,
      }),
    /project ref mismatch/i
  );

  // Unconfirmed email rejected before mutation
  const unconfirmedMock = makeMockSupabase({
    pages: [[{ id: "u-unconf", email: "unconf@test.local", email_confirmed_at: null }]],
  });
  await assert.rejects(
    () =>
      provisionCli.runProvisionAdminClaim({
        argv: ["--email=unconf@test.local", "--role=ops", "--confirm"],
        env: { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "srv" },
        createSupabaseClient: () => unconfirmedMock.client,
        logger,
      }),
    /unconfirmed/i
  );
  assert.equal(unconfirmedMock.updatedCalls.length, 0);

  // Dry-run mode does NOT mutate auth.users
  const dryMock = makeMockSupabase({
    pages: [[{ id: "u-dry", email: "dry@test.local", email_confirmed_at: "2026-01-01T00:00:00Z" }]],
  });
  const dryRes = await provisionCli.runProvisionAdminClaim({
    argv: ["--email=dry@test.local", "--role=ops"],
    env: { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "srv" },
    createSupabaseClient: () => dryMock.client,
    logger,
  });
  assert.equal(dryRes.mode, "dry-run");
  assert.equal(dryRes.requestedRole, "ops");
  assert.equal(dryMock.updatedCalls.length, 0);

  // Duplicate email across pages rejected
  const dupMock = makeMockSupabase({
    pages: [
      [{ id: "u-1", email: "dup@test.local", email_confirmed_at: "2026-01-01T00:00:00Z" }],
      [{ id: "u-2", email: "DUP@test.local", email_confirmed_at: "2026-01-01T00:00:00Z" }],
    ],
  });
  dupMock.client.auth.admin.listUsers = async ({ page }) => {
    const twoHundred = Array.from({ length: 200 }, (_, i) => ({
      id: `filler-${page}-${i}`,
      email: `filler-${page}-${i}@test.local`,
    }));
    if (page === 1) {
      twoHundred[0] = { id: "u-1", email: "dup@test.local", email_confirmed_at: "2026-01-01T00:00:00Z" };
      return { data: { users: twoHundred }, error: null };
    }
    return {
      data: { users: [{ id: "u-2", email: "DUP@test.local", email_confirmed_at: "2026-01-01T00:00:00Z" }] },
      error: null,
    };
  };
  await assert.rejects(
    () =>
      provisionCli.runProvisionAdminClaim({
        argv: ["--email=dup@test.local", "--role=admin", "--allow-remote", "--expected-project-ref=myprojref"],
        env: { SUPABASE_URL: "https://myprojref.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "srv" },
        createSupabaseClient: () => dupMock.client,
        logger,
      }),
    /Ambiguous/i
  );

  // Non-missing-table profiles lookup error aborts BEFORE mutating Auth app_metadata
  const profErrMock = makeMockSupabase({
    pages: [[{ id: "u-1", email: "admin@test.local", email_confirmed_at: "2026-01-01T00:00:00Z" }]],
    profErr: { code: "42501", message: "permission denied for schema public" },
  });
  await assert.rejects(
    () =>
      provisionCli.runProvisionAdminClaim({
        argv: ["--email=admin@test.local", "--role=ops", "--confirm"],
        env: { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "srv" },
        createSupabaseClient: () => profErrMock.client,
        logger,
      }),
    /public\.profiles lookup failed/i
  );
  assert.equal(profErrMock.updatedCalls.length, 0);

  // Missing-table error (42P01) is ignored cleanly when applying with matching ref
  const missingTblMock = makeMockSupabase({
    pages: [[{ id: "u-1", email: "admin@test.local", email_confirmed_at: "2026-01-01T00:00:00Z" }]],
    profErr: { code: "42P01", message: 'relation "public.profiles" does not exist' },
  });
  const okApplied = await provisionCli.runProvisionAdminClaim({
    argv: [
      "--email=admin@test.local",
      "--role=admin",
      "--confirm",
      "--allow-remote",
      "--expected-project-ref=myprojref",
    ],
    env: { SUPABASE_URL: "https://myprojref.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "srv" },
    createSupabaseClient: () => missingTblMock.client,
    logger,
  });
  assert.equal(okApplied.mode, "applied");
  assert.equal(okApplied.profileSynced, false);
  assert.equal(okApplied.profilesTableMissing, true);
  assert.equal(missingTblMock.updatedCalls[0].attrs.app_metadata.role, "admin");
});

test("19. Static SQL verification of Phase 4.4 forward migrations", () => {
  const restoredSql = fs.readFileSync(
    path.join(root, "supabase", "migrations", "20261213230000_protect_profiles_restored_metadata.sql"),
    "utf8"
  );
  const rpcSql = fs.readFileSync(
    path.join(root, "supabase", "migrations", "20261213231500_create_atomic_account_suspension_rpc.sql"),
    "utf8"
  );

  for (const [name, sql] of [
    ["230000", restoredSql],
    ["231500", rpcSql],
  ]) {
    assert.match(sql, /BEGIN;/, `${name} missing BEGIN`);
    assert.match(sql, /COMMIT;/, `${name} missing COMMIT`);
    assert.match(sql, /ERRCODE = '42P07'/, `${name} missing preflight guard`);
    assert.match(sql, /SECURITY INVOKER/, `${name} must use SECURITY INVOKER`);
    assert.match(sql, /SET search_path = public, auth/, `${name} must fix search_path`);
    assert.ok(!sql.includes("adminotz@gmail.com"), `${name} hardcoded admin email`);
  }

  assert.ok(restoredSql.includes("'restored_at'"));
  assert.ok(restoredSql.includes("'restored_by'"));
  assert.match(rpcSql, /FOR UPDATE/);
  assert.match(rpcSql, /deletion_requested/);
  assert.match(rpcSql, /deletion_requested_at/);
  assert.match(rpcSql, /v_existing_meta \|\| v_patch_meta/);
  assert.match(rpcSql, /INSERT INTO public\.audit_logs/);
  assert.match(rpcSql, /REVOKE ALL ON FUNCTION public\.otz_toggle_account_suspension_with_audit[\s\S]*?FROM PUBLIC, anon, authenticated/);
  assert.match(rpcSql, /GRANT EXECUTE ON FUNCTION public\.otz_toggle_account_suspension_with_audit[\s\S]*?TO service_role/);

  // Phase 4.5 forward migrations verification
  const p45CoreSql = fs.readFileSync(
    path.join(root, "supabase", "migrations", "20261213233000_enforce_active_account_helpers_and_rpcs.sql"),
    "utf8"
  );
  const p45EnqSql = fs.readFileSync(
    path.join(root, "supabase", "migrations", "20261213234500_enforce_active_account_enquiries_rls.sql"),
    "utf8"
  );

  for (const [name, sql] of [
    ["233000", p45CoreSql],
    ["234500", p45EnqSql],
  ]) {
    assert.match(sql, /BEGIN;/, `${name} missing BEGIN`);
    assert.match(sql, /COMMIT;/, `${name} missing COMMIT`);
    assert.match(sql, /ERRCODE = '42P07'/, `${name} missing preflight guard`);
    assert.ok(!sql.includes("adminotz@gmail.com"), `${name} hardcoded admin email`);
  }

  assert.match(p45CoreSql, /SET search_path = public, auth/, "233000 must fix search_path");

  assert.match(p45CoreSql, /CREATE OR REPLACE FUNCTION public\.is_active_account\(\)[\s\S]*?SECURITY DEFINER/);
  assert.match(p45CoreSql, /CREATE OR REPLACE FUNCTION public\.is_trusted_admin_or_ops\(\)[\s\S]*?public\.is_active_account\(\)/);
  assert.match(p45CoreSql, /CREATE OR REPLACE FUNCTION public\.is_listings_admin\(\)[\s\S]*?public\.is_active_account\(\)/);
  const protectBody = p45CoreSql.match(/CREATE OR REPLACE FUNCTION public\.protect_profiles_role\(\)[\s\S]*?\$\$;/)[0];
  assert.ok(!protectBody.includes("is_trusted_admin_or_ops"), "protect_profiles_role() must not bypass for is_trusted_admin_or_ops");
  assert.match(p45CoreSql, /otz_get_auth_user_state/);
  assert.match(p45CoreSql, /otz_request_account_deletion_with_audit/);
  assert.match(p45CoreSql, /REVOKE ALL ON FUNCTION public\.otz_request_account_deletion_with_audit[\s\S]*?FROM PUBLIC, anon, authenticated/);
  assert.match(p45EnqSql, /public\.is_active_account\(\)/);
});

test("20. Phase 4.5 atomic delete-account metadata preservation, app_metadata admin protection, and Admin UI API-only wiring", async () => {
  resetState();

  // 1. Authoritative app_metadata.role = 'admin' blocks ops even if profiles.role = 'brand'
  const DESYNC_ADMIN_UUID = "99999999-6666-4666-8666-333333333333";
  globalThis.__OTZ_P43_STATE__.tokens.tokDesyncAdmin = {
    id: DESYNC_ADMIN_UUID,
    email: "desync-admin@test.local",
    email_confirmed_at: new Date().toISOString(),
    app_metadata: { role: "admin" },
    user_metadata: {},
  };
  globalThis.__OTZ_P43_STATE__.profiles.push({
    id: DESYNC_ADMIN_UUID,
    email: "desync-admin@test.local",
    role: "brand",
    full_name: "Desynced App Admin",
    metadata: {},
  });
  const opsOnDesyncAdmin = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: DESYNC_ADMIN_UUID },
      "tokRealOps"
    )
  );
  assert.equal(opsOnDesyncAdmin.status, 403);

  // Ops self-suspension denied
  const opsSelfRes = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: REAL_OPS_UUID },
      "tokRealOps"
    )
  );
  assert.equal(opsSelfRes.status, 400);

  // 2. Concurrent / sequential suspension + deletion preserves unrelated metadata keys & cannot restore
  const hostProf = globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.id === HOST_UUID);
  hostProf.metadata = { custom_host_flag: "keep-on-delete" };

  const suspHost = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: HOST_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(suspHost.status, 200);
  assert.equal(hostProf.metadata.account_state, "suspended");
  assert.ok(hostProf.metadata.suspended_at);

  // Active brand calling POST /api/profile delete-account preserves unrelated metadata and writes audit
  const brandProf = globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.id === BRAND_UUID);
  brandProf.metadata = { custom_brand_note: "preserve-dpdp" };
  const delBrandRes = await profileRoute.POST(
    makeJsonReq("http://localhost/api/profile", { action: "delete-account" }, "tokBrand")
  );
  assert.equal(delBrandRes.status, 200);
  assert.equal(brandProf.metadata.custom_brand_note, "preserve-dpdp");
  assert.equal(brandProf.metadata.account_state, "deletion_requested");
  assert.ok(brandProf.metadata.deletion_requested_at);
  assert.equal(globalThis.__OTZ_P43_STATE__.audit_logs.at(-1).action, "request_account_deletion");
  assert.equal(await serverAuth.verifySessionToken("tokBrand"), null);

  // Deletion-requested brand cannot be restored via suspension workflow
  const restoreDeletedAttempt = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: BRAND_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(restoreDeletedAttempt.status, 400);
  assert.equal(brandProf.metadata.account_state, "deletion_requested");

  // Audit failure on delete-account rolls back metadata cleanly (503)
  globalThis.__OTZ_P43_STATE__.failAuditInsert = true;
  const delFailRes = await profileRoute.POST(
    makeJsonReq("http://localhost/api/profile", { action: "delete-account" }, "tokRealOps")
  );
  assert.equal(delFailRes.status, 503);
  const opsProf = globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.id === REAL_OPS_UUID);
  assert.equal(opsProf.metadata.account_state, undefined);
  globalThis.__OTZ_P43_STATE__.failAuditInsert = false;

  // 3. Static Admin UI source regression assertions (no direct browser DB queries for vendor/brand, loading/error guards present)
  const adminPageSrc = fs.readFileSync(path.join(root, "src", "app", "admin", "page.js"), "utf8");
  assert.ok(!adminPageSrc.includes('.from("vendor_submissions")'), "admin/page.js must not query vendor_submissions directly");
  assert.ok(!adminPageSrc.includes('.from("brand_requests")'), "admin/page.js must not query brand_requests directly");
  assert.match(adminPageSrc, /adminRegistryLoading/);
  assert.match(adminPageSrc, /Network error while loading admin registry and audit logs/);
});

test("21. Phase 4.6 restricted-state restoration rejection, audit rollback across transitions, and static migration verification", async () => {
  resetState();

  const brandProf = globalThis.__OTZ_P43_STATE__.profiles.find((p) => p.id === BRAND_UUID);
  for (const blockedState of ["deletion_requested", "deleted", "disabled", "banned", "deactivated"]) {
    brandProf.metadata = { account_state: blockedState, custom_keep: `keep-${blockedState}` };
    // Server session verification must ALSO reject all non-active restricted states
    assert.equal(await serverAuth.verifySessionToken("tokBrand"), null);
    const beforeAuditCount = globalThis.__OTZ_P43_STATE__.audit_logs.length;
    const res = await adminRoute.POST(
      makeJsonReq(
        "http://localhost/api/admin",
        { action: "toggle-suspension", accountId: BRAND_UUID },
        "tokRealAdmin"
      )
    );
    assert.equal(res.status, 400);
    assert.equal(brandProf.metadata.account_state, blockedState);
    assert.equal(brandProf.metadata.custom_keep, `keep-${blockedState}`);
    assert.equal(globalThis.__OTZ_P43_STATE__.audit_logs.length, beforeAuditCount);
  }

  // Successful suspension -> audit failure on restoration -> rolls back cleanly to suspended
  brandProf.metadata = { custom_keep: "preserve-all" };
  const suspOk = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: BRAND_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(suspOk.status, 200);
  assert.equal(suspOk.body.state, "suspended");
  assert.equal(brandProf.metadata.custom_keep, "preserve-all");

  globalThis.__OTZ_P43_STATE__.failAuditInsert = true;
  const restoreFail = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: BRAND_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(restoreFail.status, 503);
  assert.equal(brandProf.metadata.account_state, "suspended");
  assert.equal(brandProf.metadata.restored_at, undefined);
  assert.equal(brandProf.metadata.custom_keep, "preserve-all");
  globalThis.__OTZ_P43_STATE__.failAuditInsert = false;

  // Successful restoration after rollback preserves custom_keep and records restored_at/restored_by
  const restoreOk = await adminRoute.POST(
    makeJsonReq(
      "http://localhost/api/admin",
      { action: "toggle-suspension", accountId: BRAND_UUID },
      "tokRealAdmin"
    )
  );
  assert.equal(restoreOk.status, 200);
  assert.equal(restoreOk.body.state, "verified");
  assert.equal(brandProf.metadata.custom_keep, "preserve-all");
  assert.ok(brandProf.metadata.restored_at);
  assert.equal(brandProf.metadata.restored_by, REAL_ADMIN_UUID);

  // Static SQL verification of Phase 4.6 migrations
  const baseSql = fs.readFileSync(
    path.join(root, "supabase", "migrations", "20261213213000_create_base_operational_tables.sql"),
    "utf8"
  );
  const savedSql = fs.readFileSync(
    path.join(root, "supabase", "migrations", "20261213235000_harden_saved_listings_rls.sql"),
    "utf8"
  );
  const restrictedSql = fs.readFileSync(
    path.join(root, "supabase", "migrations", "20261213235500_harden_suspension_restricted_states.sql"),
    "utf8"
  );

  for (const [name, sql] of [
    ["213000", baseSql],
    ["235000", savedSql],
    ["235500", restrictedSql],
  ]) {
    assert.match(sql, /BEGIN;/, `${name} missing BEGIN`);
    assert.match(sql, /COMMIT;/, `${name} missing COMMIT`);
    assert.ok(!sql.includes("adminotz@gmail.com"), `${name} hardcoded admin email`);
    assert.ok(!/CREATE POLICY[\s\S]*?user_metadata/i.test(sql), `${name} legacy user_metadata policy`);
  }

  for (const tbl of ["profiles", "brand_requests", "enquiries", "vendor_submissions", "saved_listings"]) {
    assert.ok(
      baseSql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`),
      `213000 missing CREATE TABLE IF NOT EXISTS public.${tbl}`
    );
  }
  assert.match(baseSql, /handle_updated_at/);
  assert.match(baseSql, /set_profiles_updated_at/);
  assert.match(baseSql, /on_auth_user_created/);
  assert.match(baseSql, /raw_app_meta_data/);

  assert.match(savedSql, /to_regclass\('public\.saved_listings'\)/);
  assert.match(savedSql, /ERRCODE = '42P07'/);
  assert.match(savedSql, /auth\.uid\(\) = user_id[\s\S]*?public\.is_active_account\(\)/);
  assert.ok(!/\bGRANT\b/i.test(savedSql), "235000 must not grant additional privileges");

  for (const st of ["deletion_requested", "deleted", "disabled", "banned", "deactivated"]) {
    assert.ok(restrictedSql.includes(`'${st}'`), `235500 missing state ${st}`);
  }
  assert.match(restrictedSql, /FOR UPDATE/);
  assert.match(restrictedSql, /otz_get_auth_user_state/);
  assert.match(restrictedSql, /v_existing_meta \|\| v_patch_meta/);
});
