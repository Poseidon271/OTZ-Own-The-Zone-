import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";

const { loadEnvConfig } = nextEnv;

const LOCAL_SUPABASE_URL = "http://127.0.0.1:54321";
const DB_CONTAINER = "supabase_db_OTZ";
const TEST_HOST = "127.0.0.1";
const TEST_PORT = 3199;
const BASE_URL = `http://${TEST_HOST}:${TEST_PORT}`;

const SYNTHETIC_TITLES = [
  "TEST-PHASE4-Submit-Publish-01",
  "TEST-PHASE4-Submit-Reject-02",
];
const SYNTHETIC_BULK_IDS = ["TEST-PHASE4-BULK-001", "TEST-PHASE4-BULK-002"];
const SYNTHETIC_BULK_TITLES = ["TEST-PHASE4 Bulk OOH, Metro", "TEST-PHASE4 Bulk TV"];
const SYNTHETIC_HOST_EMAIL = "test-phase4-host@otz.local";
const SYNTHETIC_HOST_COMPANY = "TEST-PHASE4 Host Media";
const SYNTHETIC_TEST_PURPOSE = "otz-phase4-integration";
const SYNTHETIC_AUTH_HARNESS = "listings-phase4-local";
const SYNTHETIC_REJECT_REASON = "TEST-PHASE4 missing rate card proof";
const ROLLBACK_ACTOR_ID = "TEST-PHASE4-ROLLBACK-ACTOR";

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
      "-F",
      "|",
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

function mintAdminHmacToken(adminEmail, authSecret, runTag) {
  const jti = `test-phase4-${runTag}-${crypto.randomBytes(6).toString("hex")}`;
  const issuedAtMs = Date.now();
  const expiresAtMs = issuedAtMs + 10 * 60 * 1000;
  const payloadB64 = Buffer.from(
    JSON.stringify({
      jti,
      id: "usr-admin-1",
      email: adminEmail,
      role: "admin",
      name: "OTZ Administrator",
      iat: issuedAtMs,
      exp: expiresAtMs,
    })
  ).toString("base64url");
  const signature = crypto
    .createHmac("sha256", authSecret)
    .update(payloadB64)
    .digest("base64url");
  return {
    token: `otz_adm.${payloadB64}.${signature}`,
    jti,
    issuedAtIso: new Date(issuedAtMs).toISOString(),
    expiresAtIso: new Date(expiresAtMs).toISOString(),
  };
}

function canonicalJsonStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(",")}]`;
  }
  const sortedKeys = Object.keys(value).sort();
  return `{${sortedKeys
    .map((key) => `${JSON.stringify(key)}:${canonicalJsonStringify(value[key])}`)
    .join(",")}}`;
}

function computeAdListingsDigest() {
  const fullRowsRaw = runLocalPsql(`
    SELECT COALESCE(json_agg(to_jsonb(l) ORDER BY l.id), '[]'::json)::text
    FROM public.listings l
    WHERE l.id LIKE 'AD-%';
  `);
  const parsedRows = JSON.parse(fullRowsRaw || "[]");
  const canonicalPayload = canonicalJsonStringify(parsedRows);
  return crypto.createHash("sha256").update(canonicalPayload).digest("hex");
}

function probePortConnect(port, host) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    const done = (inUse) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(inUse);
    };
    socket.setTimeout(500);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function probePortBind(port, host) {
  return new Promise((resolve, reject) => {
    const tester = net.createServer();
    tester.once("error", (err) => {
      if (err?.code === "EADDRINUSE") {
        resolve(true);
      } else {
        reject(err);
      }
    });
    tester.once("listening", () => {
      tester.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(false);
      });
    });
    tester.listen({ port, host, exclusive: true });
  });
}

async function assertPortFree(port, host) {
  const ipv4Connected = await probePortConnect(port, host);
  if (ipv4Connected) {
    throw new Error(`Port ${port} on ${host} is already occupied; aborting without spawning or sending requests.`);
  }
  const ipv6Connected = await probePortConnect(port, "::1");
  if (ipv6Connected) {
    throw new Error(`Port ${port} on ::1 is already occupied; aborting without spawning or sending requests.`);
  }
  const boundInUse = await probePortBind(port, host);
  if (boundInUse) {
    throw new Error(`Port ${port} on ${host} failed exclusive bind check (EADDRINUSE); aborting.`);
  }
}

async function launchOwnedNextServer(port, host, env) {
  const nextCliPath = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  assert.ok(fs.existsSync(nextCliPath), `Missing Next.js CLI binary at ${nextCliPath}`);

  await assertPortFree(port, host);

  const proc = spawn(
    process.execPath,
    [nextCliPath, "start", "-p", String(port), "-H", host],
    {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    }
  );

  let exited = false;
  let exitCode = null;
  let exitSignal = null;
  let spawnError = null;
  let readySeen = false;
  let stdoutLogs = "";
  let stderrLogs = "";

  const terminateOwnedProcess = () => {
    if (proc.pid && !exited && proc.exitCode === null) {
      try {
        execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
      } catch (_) {
        try {
          proc.kill("SIGTERM");
        } catch (_) {}
      }
    }
  };

  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(
          new Error(
            `Timed out waiting for spawned Next.js server (pid=${proc.pid}) ready signal.\nSTDOUT:\n${stdoutLogs}\nSTDERR:\n${stderrLogs}`
          )
        );
      }, 25000);

      const failFast = (reason) => {
        clearTimeout(timeout);
        reject(new Error(`${reason}\nSTDOUT:\n${stdoutLogs}\nSTDERR:\n${stderrLogs}`));
      };

      proc.once("error", (err) => {
        spawnError = err;
        exited = true;
        failFast(`Spawned Next.js process failed to start: ${err.message}`);
      });

      proc.once("exit", (code, signal) => {
        exited = true;
        exitCode = code;
        exitSignal = signal;
        if (!readySeen) {
          failFast(
            `Spawned Next.js server exited prematurely before becoming ready (code=${code}, signal=${signal}).`
          );
        }
      });

      proc.stdout.on("data", (chunk) => {
        stdoutLogs += chunk.toString();
        if (!readySeen && /Ready in\s+\d+/i.test(stdoutLogs)) {
          readySeen = true;
          clearTimeout(timeout);
          resolve();
        }
      });

      proc.stderr.on("data", (chunk) => {
        stderrLogs += chunk.toString();
      });
    });

    assert.equal(exited, false, `Spawned server exited right after ready signal (code=${exitCode}, signal=${exitSignal}).`);
    assert.equal(proc.exitCode, null, "Spawned server process is no longer alive.");
    assert.equal(spawnError, null);

    // Only after spawned process signaled readiness and remains alive, verify endpoint responds 200
    const verifyRes = await fetch(`http://${host}:${port}/api/listings?id=AD-001`);
    assert.equal(verifyRes.status, 200, `Expected HTTP 200 from spawned Next.js server, got ${verifyRes.status}`);
    assert.equal(exited, false, "Spawned Next.js server exited during readiness verification.");
    assert.equal(proc.exitCode, null, "Spawned Next.js server exitCode became non-null.");
  } catch (err) {
    terminateOwnedProcess();
    throw err;
  }

  return {
    proc,
    isExited: () => exited || proc.exitCode !== null,
    terminate: terminateOwnedProcess,
    assertAlive: () => {
      if (exited || proc.exitCode !== null) {
        throw new Error(
          `Spawned Next.js server exited unexpectedly (code=${exitCode ?? proc.exitCode}, signal=${exitSignal}).\nSTDERR:\n${stderrLogs}`
        );
      }
    },
  };
}

function inspectRemainingSyntheticRecords(effectiveHostUserId) {
  const hostFilter = effectiveHostUserId
    ? `OR owner_user_id = ${sqlLiteral(effectiveHostUserId)}::uuid`
    : "";
  const leftoverListings = runLocalPsql(`
    SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json)::text
    FROM (
      SELECT id, title, owner_user_id::text AS owner_user_id, state
      FROM public.listings
      WHERE id IN (${SYNTHETIC_BULK_IDS.map(sqlLiteral).join(", ")})
         OR title IN (${[...SYNTHETIC_TITLES, ...SYNTHETIC_BULK_TITLES].map(sqlLiteral).join(", ")})
         ${hostFilter}
      ORDER BY id
    ) t;
  `);
  return JSON.parse(leftoverListings || "[]");
}

async function main() {
  // 0. Load .env.local -> .env (matching Next.js runtime precedence) and enforce local guards
  loadEnvConfig(process.cwd(), false);

  const publicUrl = assertLocalUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL");
  const serverUrl = assertLocalUrl(process.env.SUPABASE_URL, "SUPABASE_URL");
  assert.ok(
    fs.existsSync(path.join(process.cwd(), ".next")),
    ".next build directory is required; run npm run build first."
  );

  const sbStatus = parseEnvText(
    execFileSync("npx.cmd", ["supabase", "status", "-o", "env"], {
      encoding: "utf8",
      shell: true,
    })
  );
  assertLocalUrl(sbStatus.API_URL, "supabase status API_URL");

  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  assert.ok(anonKey && anonKey !== "placeholder-anon-key", "Local NEXT_PUBLIC_SUPABASE_ANON_KEY is required.");
  assert.ok(serviceKey && serviceKey !== "placeholder-service-key", "Local SUPABASE_SERVICE_ROLE_KEY is required.");
  assert.notEqual(anonKey, serviceKey, "Service role key must differ from anon key.");

  const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const authSecret = (process.env.AUTH_SECRET || "").trim();
  assert.ok(
    adminEmail && authSecret.length >= 16,
    "ADMIN_EMAIL and AUTH_SECRET (>=16 chars) are required for local admin HMAC auth."
  );

  const sbAdmin = createClient(serverUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const sbPublic = createClient(publicUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Capture dynamic baseline counts and verify zero pre-existing synthetic records
  const baselineRow = runLocalPsql(`
    SELECT
      (SELECT count(*) FROM public.listings),
      (SELECT count(*) FROM public.listings WHERE id LIKE 'AD-%'),
      (SELECT count(*) FROM public.audit_logs),
      (
        SELECT count(*)
        FROM public.listings
        WHERE id IN (${SYNTHETIC_BULK_IDS.map(sqlLiteral).join(", ")})
           OR title IN (${[...SYNTHETIC_TITLES, ...SYNTHETIC_BULK_TITLES].map(sqlLiteral).join(", ")})
      ),
      (SELECT count(*) FROM auth.users WHERE lower(email) = ${sqlLiteral(SYNTHETIC_HOST_EMAIL)});
  `).split("|").map(Number);

  const [
    initialTotalListings,
    initialAdCount,
    initialAuditLogsCount,
    preExistingTestListings,
    preExistingTestUsers,
  ] = baselineRow;

  assert.equal(initialAdCount, 100, `Expected 100 original AD-* listings, got ${initialAdCount}.`);
  assert.equal(
    preExistingTestListings,
    0,
    `Expected 0 pre-existing synthetic test listings, got ${preExistingTestListings}.`
  );
  assert.equal(
    preExistingTestUsers,
    0,
    `Expected 0 pre-existing synthetic test Auth users for ${SYNTHETIC_HOST_EMAIL}, got ${preExistingTestUsers}.`
  );

  const initialAdIdsRaw = runLocalPsql("SELECT id FROM public.listings WHERE id LIKE 'AD-%' ORDER BY id;");
  const initialAdIds = initialAdIdsRaw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  assert.equal(initialAdIds.length, initialAdCount);

  const initialAdDigest = computeAdListingsDigest();
  const runTag = `phase4-${crypto.randomUUID()}`;

  const trackedSubmitIds = new Set();
  const trackedBulkIds = new Set();
  let attemptedAuthProvision = false;
  let createdHostUserId = null;
  let createdAdminJti = null;
  let serverHandle = null;
  let primaryError = null;

  try {
    // Provision ephemeral local Next.js server owned directly by this runner
    serverHandle = await launchOwnedNextServer(TEST_PORT, TEST_HOST, {
      ...process.env,
      NODE_ENV: "production",
      NEXT_PUBLIC_SUPABASE_URL: LOCAL_SUPABASE_URL,
      SUPABASE_URL: LOCAL_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    });
    serverHandle.assertAlive();

    // Provision synthetic host user in local Supabase Auth and obtain a real host JWT
    const hostPassword = `TestPhase4!${crypto.randomBytes(12).toString("hex")}`;
    attemptedAuthProvision = true;
    const { data: createdUserData, error: createUserErr } = await sbAdmin.auth.admin.createUser({
      email: SYNTHETIC_HOST_EMAIL,
      password: hostPassword,
      email_confirm: true,
      app_metadata: { role: "host", otz_test_harness: SYNTHETIC_AUTH_HARNESS },
      user_metadata: {
        company: SYNTHETIC_HOST_COMPANY,
        full_name: "TEST-PHASE4 Host",
        test_purpose: SYNTHETIC_TEST_PURPOSE,
        test_run_id: runTag,
      },
    });
    assert.ifError(createUserErr);
    createdHostUserId = createdUserData?.user?.id;
    assert.ok(createdHostUserId, "Expected created synthetic host UUID.");

    const { data: signInData, error: signInErr } = await sbPublic.auth.signInWithPassword({
      email: SYNTHETIC_HOST_EMAIL,
      password: hostPassword,
    });
    assert.ifError(signInErr);
    const hostAccessToken = signInData?.session?.access_token;
    assert.ok(hostAccessToken, "Expected host JWT access token from local Supabase Auth.");

    const {
      token: adminToken,
      jti: adminJti,
      issuedAtIso: adminIssuedAt,
      expiresAtIso: adminExpiresAt,
    } = mintAdminHmacToken(adminEmail, authSecret, runTag);

    createdAdminJti = adminJti;
    runLocalPsql(`
      INSERT INTO public.admin_sessions (jti, actor_id, email, role, issued_at, expires_at, metadata)
      VALUES (
        ${sqlLiteral(adminJti)},
        'usr-admin-1',
        ${sqlLiteral(adminEmail)},
        'admin',
        ${sqlLiteral(adminIssuedAt)}::timestamptz,
        ${sqlLiteral(adminExpiresAt)}::timestamptz,
        jsonb_build_object('test_purpose', ${sqlLiteral(SYNTHETIC_TEST_PURPOSE)})
      );
    `);

    // =========================================================================
    // SCENARIO 1: Host listing submission (#1) via POST /api/listings/submit
    // =========================================================================
    const submit1Res = await fetch(`${BASE_URL}/api/listings/submit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${hostAccessToken}`,
      },
      body: JSON.stringify({
        id: "TEST-PHASE4-SPOOF-ID",
        owner_account_id: "spoofed-account",
        owner_user_id: "99999999-9999-4999-8999-999999999999",
        state: "published",
        verified: true,
        is_otz_original: true,
        title: SYNTHETIC_TITLES[0],
        media_type: "OOH",
        parent_network: "TEST-PHASE4 Network",
        geography: ["Mumbai"],
        niche_tags: ["FMCG"],
        language: ["English"],
        formats: ["Digital Gantry"],
        visibility_metric: "400,000 views",
        reach_source: "Platform Insights",
        price_band: "₹50K - ₹2L",
        raw_price: 85000,
        specs: "Synthetic Phase 4 submission #1",
      }),
    });
    const submit1Json = await submit1Res.json();
    assert.equal(submit1Res.status, 200);
    assert.equal(submit1Json.success, true);
    assert.ok(submit1Json.listingId?.startsWith("lst-"), "Server must generate lst-* ID.");
    assert.notEqual(submit1Json.listingId, "TEST-PHASE4-SPOOF-ID");
    const submit1Id = submit1Json.listingId;
    trackedSubmitIds.add(submit1Id);

    const row1 = runLocalPsql(`
      SELECT state || '|' || verified::text || '|' || is_otz_original::text || '|' ||
             COALESCE(rejection_reason, '') || '|' || owner_account_id || '|' ||
             COALESCE(owner_user_id::text, '') || '|' || title
      FROM public.listings WHERE id = ${sqlLiteral(submit1Id)};
    `);
    assert.equal(
      row1,
      `submitted|false|false||${createdHostUserId}|${createdHostUserId}|${SYNTHETIC_TITLES[0]}`
    );

    const pubHidden1 = await fetch(`${BASE_URL}/api/listings?id=${encodeURIComponent(submit1Id)}`);
    assert.equal(pubHidden1.status, 404);
    const pubListBeforeMod = await (await fetch(`${BASE_URL}/api/listings`)).json();
    assert.equal(pubListBeforeMod.listings.some((l) => l.id === submit1Id), false);

    const audit1 = runLocalPsql(`
      SELECT action || '|' || actor_id || '|' || entity || '|' || entity_id || '|' ||
             COALESCE(before::text, 'NULL') || '|' || (after->>'state')
      FROM public.audit_logs
      WHERE entity = 'listings' AND entity_id = ${sqlLiteral(submit1Id)};
    `);
    assert.equal(
      audit1,
      `submit_host_listing|${createdHostUserId}|listings|${submit1Id}|NULL|submitted`
    );
    console.log("SCENARIO_1_HOST_SUBMIT: PASS id=" + submit1Id);

    // =========================================================================
    // SCENARIO 2: Moderate synthetic listing #1 to published
    // =========================================================================
    const pubModRes = await fetch(`${BASE_URL}/api/admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: "publish-listing", id: submit1Id }),
    });
    const pubModJson = await pubModRes.json();
    assert.equal(pubModRes.status, 200);
    assert.equal(pubModJson.success, true);

    const row1Pub = runLocalPsql(`
      SELECT state || '|' || verified::text || '|' || COALESCE(rejection_reason, 'NULL')
      FROM public.listings WHERE id = ${sqlLiteral(submit1Id)};
    `);
    assert.equal(row1Pub, "published|true|NULL");

    const pubVisible1 = await fetch(`${BASE_URL}/api/listings?id=${encodeURIComponent(submit1Id)}`);
    assert.equal(pubVisible1.status, 200);

    const audit2 = runLocalPsql(`
      SELECT action || '|' || actor_id || '|' || (before->>'state') || '|' ||
             (after->>'state') || '|' || (after->>'verified')
      FROM public.audit_logs
      WHERE entity = 'listings' AND entity_id = ${sqlLiteral(submit1Id)} AND action = 'publish_listing';
    `);
    assert.equal(audit2, "publish_listing|usr-admin-1|submitted|published|true");
    console.log("SCENARIO_2_ADMIN_PUBLISH: PASS id=" + submit1Id);

    // =========================================================================
    // SCENARIO 3: Create second synthetic listing and reject it
    // =========================================================================
    const submit2Res = await fetch(`${BASE_URL}/api/listings/submit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${hostAccessToken}`,
      },
      body: JSON.stringify({
        title: SYNTHETIC_TITLES[1],
        media_type: "Print",
        parent_network: "TEST-PHASE4 Network",
        geography: ["Delhi-NCR"],
        niche_tags: ["Corporate & B2B"],
        language: ["English"],
        formats: ["Full Page"],
        visibility_metric: "200,000 readers",
        reach_source: "ABC Verified",
        price_band: "₹2L - ₹10L",
        raw_price: 220000,
      }),
    });
    const submit2Json = await submit2Res.json();
    assert.equal(submit2Res.status, 200);
    const submit2Id = submit2Json.listingId;
    trackedSubmitIds.add(submit2Id);

    const rejModRes = await fetch(`${BASE_URL}/api/admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: "reject-listing",
        id: submit2Id,
        reason: SYNTHETIC_REJECT_REASON,
      }),
    });
    const rejModJson = await rejModRes.json();
    assert.equal(rejModRes.status, 200);
    assert.equal(rejModJson.success, true);

    const row2Rej = runLocalPsql(`
      SELECT state || '|' || verified::text || '|' || COALESCE(rejection_reason, '')
      FROM public.listings WHERE id = ${sqlLiteral(submit2Id)};
    `);
    assert.equal(row2Rej, `rejected|false|${SYNTHETIC_REJECT_REASON}`);

    const pubHidden2 = await fetch(`${BASE_URL}/api/listings?id=${encodeURIComponent(submit2Id)}`);
    assert.equal(pubHidden2.status, 404);

    const audit3 = runLocalPsql(`
      SELECT action || '|' || actor_id || '|' || (before->>'state') || '|' ||
             (after->>'state') || '|' || (after->>'rejection_reason')
      FROM public.audit_logs
      WHERE entity = 'listings' AND entity_id = ${sqlLiteral(submit2Id)} AND action = 'reject_listing';
    `);
    assert.equal(
      audit3,
      `reject_listing|usr-admin-1|submitted|rejected|${SYNTHETIC_REJECT_REASON}`
    );
    console.log("SCENARIO_3_SUBMIT_AND_REJECT: PASS id=" + submit2Id);

    // =========================================================================
    // SCENARIO 4: Bulk CSV import of two synthetic listings
    // =========================================================================
    const validCsv = [
      "id,title,media_type,parent_network,geography,niche_tags,language,visibility_metric,reach_source,price_band,raw_price,formats",
      `${SYNTHETIC_BULK_IDS[0]},"${SYNTHETIC_BULK_TITLES[0]}",OOH,"TEST-PHASE4 Net",Mumbai;Pune,FMCG,English,500K views,Platform Insights,"₹10K - ₹50K",45000,"Static;Digital"`,
      `${SYNTHETIC_BULK_IDS[1]},"${SYNTHETIC_BULK_TITLES[1]}",TV,"TEST-PHASE4 Net",National,Retail,English;Hindi,2M reach,BARC Data,₹10L+,1200000,"30s Ad Spot"`,
    ].join("\r\n");

    trackedBulkIds.add(SYNTHETIC_BULK_IDS[0]);
    trackedBulkIds.add(SYNTHETIC_BULK_IDS[1]);

    const bulkRes = await fetch(`${BASE_URL}/api/admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: "import-csv", csvText: validCsv }),
    });
    const bulkJson = await bulkRes.json();
    assert.equal(bulkRes.status, 200);
    assert.equal(bulkJson.success, true);
    assert.equal(bulkJson.importedCount, 2);
    assert.equal(bulkJson.rowsParsed, 2);
    assert.deepEqual(bulkJson.errorRows, []);

    const bulkDbRaw = runLocalPsql(`
      SELECT COALESCE(json_agg(row_to_json(t) ORDER BY t.id), '[]'::json)::text
      FROM (
        SELECT id, title, parent_network, state, verified, owner_account_id,
               owner_user_id::text AS owner_user_id, geography, language, formats
        FROM public.listings
        WHERE id IN (${SYNTHETIC_BULK_IDS.map(sqlLiteral).join(", ")})
      ) t;
    `);
    const bulkDbRows = JSON.parse(bulkDbRaw);
    assert.equal(bulkDbRows.length, 2);

    assert.equal(bulkDbRows[0].id, SYNTHETIC_BULK_IDS[0]);
    assert.equal(bulkDbRows[0].title, SYNTHETIC_BULK_TITLES[0]);
    assert.equal(bulkDbRows[0].parent_network, "TEST-PHASE4 Net");
    assert.equal(bulkDbRows[0].state, "published");
    assert.equal(bulkDbRows[0].verified, true);
    assert.equal(bulkDbRows[0].owner_account_id, "acc-admin-1");
    assert.equal(bulkDbRows[0].owner_user_id, null);
    assert.deepEqual(bulkDbRows[0].geography, ["Mumbai", "Pune"]);
    assert.deepEqual(bulkDbRows[0].language, ["English"]);
    assert.deepEqual(bulkDbRows[0].formats, ["Static", "Digital"]);

    assert.equal(bulkDbRows[1].id, SYNTHETIC_BULK_IDS[1]);
    assert.equal(bulkDbRows[1].title, SYNTHETIC_BULK_TITLES[1]);
    assert.equal(bulkDbRows[1].parent_network, "TEST-PHASE4 Net");
    assert.equal(bulkDbRows[1].state, "published");
    assert.equal(bulkDbRows[1].verified, true);
    assert.equal(bulkDbRows[1].owner_account_id, "acc-admin-1");
    assert.equal(bulkDbRows[1].owner_user_id, null);
    assert.deepEqual(bulkDbRows[1].geography, ["National"]);
    assert.deepEqual(bulkDbRows[1].language, ["English", "Hindi"]);
    assert.deepEqual(bulkDbRows[1].formats, ["30s Ad Spot"]);

    const bulkAudit = runLocalPsql(`
      SELECT action || '|' || actor_id || '|' || COALESCE(entity_id, 'NULL') || '|' || (after->>'count') || '|' ||
             jsonb_array_length(COALESCE(after->'ids', '[]'::jsonb))::text
      FROM public.audit_logs
      WHERE entity = 'listings'
        AND action = 'csv_bulk_import'
        AND entity_id IS NULL
        AND jsonb_array_length(COALESCE(after->'ids', '[]'::jsonb)) = 2
        AND after->'ids' @> '["TEST-PHASE4-BULK-001", "TEST-PHASE4-BULK-002"]'::jsonb
        AND '["TEST-PHASE4-BULK-001", "TEST-PHASE4-BULK-002"]'::jsonb @> COALESCE(after->'ids', '[]'::jsonb);
    `);
    assert.equal(bulkAudit, "csv_bulk_import|usr-admin-1|NULL|2|2");
    console.log("SCENARIO_4_BULK_CSV_IMPORT: PASS");

    // =========================================================================
    // SCENARIO 5: Duplicate IDs and invalid inputs (no partial writes)
    // =========================================================================
    const expectedListingsAfterS4 = initialTotalListings + 4;
    const expectedAuditAfterS4 = initialAuditLogsCount + 5;

    const countBeforeS5 = runLocalPsql(
      "SELECT (SELECT count(*) FROM public.listings) || '|' || (SELECT count(*) FROM public.audit_logs);"
    );
    assert.equal(countBeforeS5, `${expectedListingsAfterS4}|${expectedAuditAfterS4}`);

    // 5a. Intra-batch duplicate ID -> 400
    const dupBatchRes = await fetch(`${BASE_URL}/api/admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        action: "import-csv",
        csvText: [
          "id,title,media_type,parent_network,geography,visibility_metric,reach_source,price_band,raw_price,formats",
          "TEST-PHASE4-DUP-001,Dup A,OOH,Net,Mumbai,100K,IRS,Band,1000,Slot",
          "TEST-PHASE4-DUP-001,Dup B,OOH,Net,Delhi,100K,IRS,Band,2000,Slot",
        ].join("\n"),
      }),
    });
    assert.equal(dupBatchRes.status, 400);

    // 5b. Existing DB ID conflict -> 409, sibling NEVER-INSERTED row must NOT insert
    const conflictBatchRes = await fetch(`${BASE_URL}/api/admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        action: "import-csv",
        csvText: [
          "id,title,media_type,parent_network,geography,visibility_metric,reach_source,price_band,raw_price,formats",
          "TEST-PHASE4-NEVER-INSERTED,Should Roll Back,OOH,Net,Mumbai,100K,IRS,Band,1000,Slot",
          `${SYNTHETIC_BULK_IDS[0]},Conflict Existing,OOH,Net,Mumbai,100K,IRS,Band,45000,Slot`,
        ].join("\n"),
      }),
    });
    assert.equal(conflictBatchRes.status, 409);

    // 5c. Invalid numeric raw_price -> 400
    const badPriceRes = await fetch(`${BASE_URL}/api/admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        action: "import-csv",
        csvText: [
          "id,title,media_type,parent_network,geography,visibility_metric,reach_source,price_band,raw_price,formats",
          "TEST-PHASE4-INVALID-001,Bad Price,OOH,Net,Mumbai,100K,IRS,Band,-10,Slot",
        ].join("\n"),
      }),
    });
    assert.equal(badPriceRes.status, 400);

    const strayCount = Number(
      runLocalPsql(`
        SELECT count(*) FROM public.listings
        WHERE id IN ('TEST-PHASE4-DUP-001', 'TEST-PHASE4-NEVER-INSERTED', 'TEST-PHASE4-INVALID-001');
      `)
    );
    assert.equal(strayCount, 0);

    const countAfterS5 = runLocalPsql(
      "SELECT (SELECT count(*) FROM public.listings) || '|' || (SELECT count(*) FROM public.audit_logs);"
    );
    assert.equal(countAfterS5, `${expectedListingsAfterS4}|${expectedAuditAfterS4}`);
    console.log("SCENARIO_5_DUPLICATES_AND_INVALID: PASS");

    // =========================================================================
    // SCENARIO 6: Transactional audit-failure rollback & service_role check
    // (Isolated outer BEGIN ... ROLLBACK with temporary test-only trigger)
    // =========================================================================
    const rollbackCheck = runLocalPsql(`
      BEGIN;

      CREATE FUNCTION public._otz_test_abort_audit()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      AS $fn$
      BEGIN
        RAISE EXCEPTION 'Simulated audit_logs failure' USING ERRCODE = 'P0001';
      END;
      $fn$;

      CREATE TRIGGER _trg_otz_test_abort_audit
      BEFORE INSERT ON public.audit_logs
      FOR EACH ROW
      WHEN (NEW.actor_id = ${sqlLiteral(ROLLBACK_ACTOR_ID)})
      EXECUTE FUNCTION public._otz_test_abort_audit();

      DO $test$
      DECLARE
        v_auth_denied BOOLEAN := false;
        v_create_rolled_back BOOLEAN := false;
        v_bulk_rolled_back BOOLEAN := false;
        v_cnt INT;
      BEGIN
        -- 6a. Authenticated role must be denied RPC execution
        BEGIN
          SET LOCAL ROLE authenticated;
          PERFORM public.otz_create_listing_with_audit(
            '{"id":"TEST-PHASE4-AUTH-DENIED","title":"Denied","media_type":"OOH"}'::jsonb,
            ${sqlLiteral(ROLLBACK_ACTOR_ID)}
          );
        EXCEPTION WHEN insufficient_privilege THEN
          v_auth_denied := true;
        END;
        IF NOT v_auth_denied THEN
          RAISE EXCEPTION 'Expected authenticated role to be denied RPC execution';
        END IF;

        -- 6b. service_role create RPC reaches audit_logs, triggers abort, and rolls back listing
        BEGIN
          SET LOCAL ROLE service_role;
          PERFORM public.otz_create_listing_with_audit(
            jsonb_build_object(
              'id', 'TEST-PHASE4-ROLLBACK-CREATE',
              'owner_account_id', 'acc-ops-1',
              'media_type', 'OOH',
              'title', 'TEST-PHASE4-Rollback-Create',
              'parent_network', 'Rollback Net',
              'geography', '["Mumbai"]'::jsonb,
              'niche_tags', '["FMCG"]'::jsonb,
              'language', '["English"]'::jsonb,
              'formats', '["Static"]'::jsonb,
              'visibility_metric', '100K',
              'reach_source', 'IRS',
              'price_band', '₹10K - ₹50K',
              'raw_price', 15000
            ),
            ${sqlLiteral(ROLLBACK_ACTOR_ID)}
          );
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM LIKE '%Simulated audit_logs failure%' THEN
            v_create_rolled_back := true;
          ELSE
            RAISE;
          END IF;
        END;
        IF NOT v_create_rolled_back THEN
          RAISE EXCEPTION 'Expected create RPC audit abort to raise Simulated audit_logs failure';
        END IF;

        -- 6c. service_role bulk RPC reaches audit_logs, triggers abort, and rolls back batch
        BEGIN
          SET LOCAL ROLE service_role;
          PERFORM public.otz_bulk_import_listings_with_audit(
            jsonb_build_array(
              jsonb_build_object(
                'id', 'TEST-PHASE4-ROLLBACK-BULK-1',
                'owner_account_id', 'acc-admin-1',
                'media_type', 'Print',
                'title', 'TEST-PHASE4-Rollback-Bulk',
                'parent_network', 'Rollback Net',
                'geography', '["Delhi"]'::jsonb,
                'niche_tags', '["Tech"]'::jsonb,
                'language', '["English"]'::jsonb,
                'formats', '["Full Page"]'::jsonb,
                'visibility_metric', '200K',
                'reach_source', 'ABC',
                'price_band', '₹50K - ₹2L',
                'raw_price', 75000
              )
            ),
            ${sqlLiteral(ROLLBACK_ACTOR_ID)}
          );
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM LIKE '%Simulated audit_logs failure%' THEN
            v_bulk_rolled_back := true;
          ELSE
            RAISE;
          END IF;
        END;
        IF NOT v_bulk_rolled_back THEN
          RAISE EXCEPTION 'Expected bulk RPC audit abort to raise Simulated audit_logs failure';
        END IF;

        SELECT count(*) INTO v_cnt
        FROM public.listings
        WHERE id IN ('TEST-PHASE4-ROLLBACK-CREATE', 'TEST-PHASE4-ROLLBACK-BULK-1');
        IF v_cnt <> 0 THEN
          RAISE EXCEPTION 'Rollback failed: found % leftover listing row(s)', v_cnt;
        END IF;

        SELECT count(*) INTO v_cnt
        FROM public.audit_logs
        WHERE actor_id = ${sqlLiteral(ROLLBACK_ACTOR_ID)};
        IF v_cnt <> 0 THEN
          RAISE EXCEPTION 'Rollback failed: found % leftover audit row(s)', v_cnt;
        END IF;
      END;
      $test$;

      ROLLBACK;
      SELECT 'ATOMICITY_OK';
    `);
    assert.ok(rollbackCheck.endsWith("ATOMICITY_OK"), "Expected ATOMICITY_OK from SQL rollback check.");
    console.log("SCENARIO_6_AUDIT_ATOMICITY_ROLLBACK: PASS");

    // Verify Admin scope returns baseline + 4 synthetic rows and preserves all original AD-* IDs
    serverHandle.assertAlive();
    const adminScopeRes = await fetch(`${BASE_URL}/api/listings?scope=admin`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const adminScopeJson = await adminScopeRes.json();
    assert.equal(adminScopeRes.status, 200);
    assert.equal(adminScopeJson.listings.length, expectedListingsAfterS4);

    const returnedIds = new Set(adminScopeJson.listings.map((item) => item.id));
    assert.ok(returnedIds.has(submit1Id), `Admin scope missing submitted #1 (${submit1Id}).`);
    assert.ok(returnedIds.has(submit2Id), `Admin scope missing submitted #2 (${submit2Id}).`);
    for (const bulkId of SYNTHETIC_BULK_IDS) {
      assert.ok(returnedIds.has(bulkId), `Admin scope missing bulk ID (${bulkId}).`);
    }
    for (const adId of initialAdIds) {
      assert.ok(returnedIds.has(adId), `Admin scope missing original AD-* ID (${adId}).`);
    }
    console.log("ADMIN_SCOPE_VERIFICATION: PASS count=" + adminScopeJson.listings.length);
  } catch (err) {
    primaryError = err;
  } finally {
    if (serverHandle) {
      serverHandle.terminate();
    }

    let cleanupError = null;
    try {
      // Step 1: Failure-safe resolution of temporary Auth host UUID
      let verifiedHostUserId = createdHostUserId;
      let ambiguousAuthMessage = null;
      let authResolutionStatus = verifiedHostUserId ? "verified" : "not_attempted";

      if (!verifiedHostUserId && attemptedAuthProvision) {
        const authLookupRaw = runLocalPsql(`
          SELECT COALESCE(json_agg(row_to_json(u)), '[]'::json)::text
          FROM (
            SELECT
              id::text AS id,
              lower(email) AS email,
              raw_app_meta_data->>'role' AS app_role,
              raw_app_meta_data->>'otz_test_harness' AS harness,
              raw_user_meta_data->>'company' AS company,
              raw_user_meta_data->>'test_purpose' AS purpose,
              raw_user_meta_data->>'test_run_id' AS run_id
            FROM auth.users
            WHERE lower(email) = ${sqlLiteral(SYNTHETIC_HOST_EMAIL)}
          ) u;
        `);
        const authMatches = JSON.parse(authLookupRaw || "[]");
        if (authMatches.length === 0) {
          authResolutionStatus = "absent";
          ambiguousAuthMessage = `Auth cleanup could not be verified for ${SYNTHETIC_HOST_EMAIL}: matching account status=absent (no Auth user UUID established; refusing unsafe deletion)`;
        } else if (authMatches.length === 1) {
          const candidate = authMatches[0];
          const metadataExactMatch =
            candidate.email === SYNTHETIC_HOST_EMAIL &&
            candidate.app_role === "host" &&
            candidate.harness === SYNTHETIC_AUTH_HARNESS &&
            candidate.company === SYNTHETIC_HOST_COMPANY &&
            candidate.purpose === SYNTHETIC_TEST_PURPOSE &&
            candidate.run_id === runTag;

          if (metadataExactMatch) {
            verifiedHostUserId = candidate.id;
            authResolutionStatus = "verified";
          } else {
            authResolutionStatus = "found";
            ambiguousAuthMessage = `Auth cleanup could not be verified for ${SYNTHETIC_HOST_EMAIL}: matching account status=found (metadata mismatch on leftover user ${JSON.stringify(candidate)}; refusing unsafe Auth user deletion)`;
          }
        } else {
          authResolutionStatus = "ambiguous";
          ambiguousAuthMessage = `Auth cleanup could not be verified for ${SYNTHETIC_HOST_EMAIL}: matching account status=ambiguous (${authMatches.length} accounts found: ${JSON.stringify(authMatches)}; refusing unsafe Auth user deletion)`;
        }

        if (!verifiedHostUserId && !ambiguousAuthMessage) {
          ambiguousAuthMessage = `Auth cleanup could not be verified for ${SYNTHETIC_HOST_EMAIL}: matching account status=${authResolutionStatus} (no Auth user UUID established; refusing unsafe deletion)`;
        }
      }

      // Step 2: Failure-safe submission & bulk discovery from PostgreSQL
      const verifiedSubmitIdSet = new Set();
      let ambiguityMessage = ambiguousAuthMessage;

      const discoveredSubmissionsRaw = runLocalPsql(`
        SELECT COALESCE(json_agg(row_to_json(s)), '[]'::json)::text
        FROM (
          SELECT id, title, owner_user_id::text AS owner_user_id
          FROM public.listings
          WHERE title IN (${SYNTHETIC_TITLES.map(sqlLiteral).join(", ")})
          ORDER BY id
        ) s;
      `);
      const discoveredSubmissions = JSON.parse(discoveredSubmissionsRaw || "[]");

      if (discoveredSubmissions.length > 0) {
        if (!verifiedHostUserId) {
          ambiguityMessage =
            (ambiguityMessage ? ambiguityMessage + "; " : "") +
            `Cannot verify ownership for discovered submission rows without verified host UUID: ${JSON.stringify(discoveredSubmissions)}`;
        } else {
          const invalidCandidates = discoveredSubmissions.filter(
            (row) =>
              !row.id.startsWith("lst-") ||
              row.id.startsWith("AD-") ||
              row.owner_user_id !== verifiedHostUserId
          );
          if (invalidCandidates.length > 0 || discoveredSubmissions.length > 2) {
            ambiguityMessage =
              (ambiguityMessage ? ambiguityMessage + "; " : "") +
              `Ambiguous synthetic submission rows detected; refusing deletion: ${JSON.stringify(discoveredSubmissions)}`;
          } else {
            for (const row of discoveredSubmissions) {
              verifiedSubmitIdSet.add(row.id);
            }
          }
        }
      }

      // Confirm every tracked submit ID matches positively verified DB rows (if still present in DB)
      for (const trackedId of trackedSubmitIds) {
        if (!verifiedSubmitIdSet.has(trackedId)) {
          const existsRaw = runLocalPsql(
            `SELECT COALESCE(json_agg(row_to_json(x)), '[]'::json)::text FROM (SELECT id, title, owner_user_id::text AS owner_user_id FROM public.listings WHERE id = ${sqlLiteral(trackedId)}) x;`
          );
          const existsRows = JSON.parse(existsRaw || "[]");
          if (existsRows.length > 0) {
            const row = existsRows[0];
            if (
              row.id.startsWith("lst-") &&
              !row.id.startsWith("AD-") &&
              SYNTHETIC_TITLES.includes(row.title) &&
              verifiedHostUserId &&
              row.owner_user_id === verifiedHostUserId
            ) {
              verifiedSubmitIdSet.add(row.id);
            } else {
              ambiguityMessage =
                (ambiguityMessage ? ambiguityMessage + "; " : "") +
                `Tracked submit ID ${trackedId} failed ownership/title verification: ${JSON.stringify(row)}`;
            }
          }
        }
      }

      // Discover any bulk test records created by this run using exact IDs, titles & ownership
      const expectedBulkTitleById = new Map(
        SYNTHETIC_BULK_IDS.map((id, idx) => [id, SYNTHETIC_BULK_TITLES[idx]])
      );
      const verifiedBulkIdSet = new Set();
      if (trackedBulkIds.size > 0) {
        const discoveredBulkRaw = runLocalPsql(`
          SELECT COALESCE(json_agg(row_to_json(b)), '[]'::json)::text
          FROM (
            SELECT id, title, owner_account_id, owner_user_id::text AS owner_user_id
            FROM public.listings
            WHERE id IN (${[...trackedBulkIds].map(sqlLiteral).join(", ")})
            ORDER BY id
          ) b;
        `);
        const discoveredBulk = JSON.parse(discoveredBulkRaw || "[]");
        const invalidBulk = discoveredBulk.filter(
          (row) =>
            typeof row.id !== "string" ||
            row.id.startsWith("AD-") ||
            !trackedBulkIds.has(row.id) ||
            !SYNTHETIC_BULK_IDS.includes(row.id) ||
            !SYNTHETIC_BULK_TITLES.includes(row.title) ||
            expectedBulkTitleById.get(row.id) !== row.title ||
            row.owner_account_id !== "acc-admin-1" ||
            row.owner_user_id !== null
        );
        if (invalidBulk.length > 0 || discoveredBulk.length > SYNTHETIC_BULK_IDS.length) {
          ambiguityMessage =
            (ambiguityMessage ? ambiguityMessage + "; " : "") +
            `Ambiguous bulk test rows detected; refusing deletion: ${JSON.stringify(discoveredBulk)}`;
        } else {
          for (const row of discoveredBulk) {
            verifiedBulkIdSet.add(row.id);
          }
        }
      }

      if (ambiguityMessage) {
        const remaining = inspectRemainingSyntheticRecords(verifiedHostUserId);
        throw new Error(`${ambiguityMessage}. Remaining records: ${JSON.stringify(remaining)}`);
      }

      const verifiedIds = [...verifiedSubmitIdSet, ...verifiedBulkIdSet];
      const hasBulkAuditMatch =
        trackedBulkIds.size === 2 &&
        Number(
          runLocalPsql(`
            SELECT count(*)
            FROM public.audit_logs
            WHERE entity = 'listings'
              AND action = 'csv_bulk_import'
              AND entity_id IS NULL
              AND jsonb_array_length(COALESCE(after -> 'ids', '[]'::jsonb)) = 2
              AND after -> 'ids' @> '["TEST-PHASE4-BULK-001", "TEST-PHASE4-BULK-002"]'::jsonb
              AND '["TEST-PHASE4-BULK-001", "TEST-PHASE4-BULK-002"]'::jsonb @> COALESCE(after -> 'ids', '[]'::jsonb);
          `)
        ) > 0;

      if (verifiedIds.length > 0 || hasBulkAuditMatch) {
        const verifiedListSql = verifiedIds.map(sqlLiteral).join(", ");
        const entityIdPredicate =
          verifiedIds.length > 0 ? `entity_id IN (${verifiedListSql})` : "FALSE";
        const bulkAuditDeleteClause = hasBulkAuditMatch
          ? `OR (
              action = 'csv_bulk_import'
              AND entity_id IS NULL
              AND jsonb_array_length(COALESCE(after -> 'ids', '[]'::jsonb)) = 2
              AND after -> 'ids' @> '["TEST-PHASE4-BULK-001", "TEST-PHASE4-BULK-002"]'::jsonb
              AND '["TEST-PHASE4-BULK-001", "TEST-PHASE4-BULK-002"]'::jsonb @> COALESCE(after -> 'ids', '[]'::jsonb)
            )`
          : "";

        runLocalPsql(`
          BEGIN;

          DELETE FROM public.audit_logs
          WHERE entity = 'listings'
            AND (
              ${entityIdPredicate}
              ${bulkAuditDeleteClause}
            );

          ${
            createdAdminJti
              ? `DELETE FROM public.admin_sessions WHERE jti = ${sqlLiteral(createdAdminJti)};`
              : ""
          }

          ${
            verifiedIds.length > 0
              ? `DELETE FROM public.listings
                 WHERE id NOT LIKE 'AD-%'
                   AND id IN (${verifiedListSql});`
              : ""
          }

          DO $$
          DECLARE
            v_total INT;
            v_ad INT;
            v_audit INT;
          BEGIN
            SELECT count(*), count(*) FILTER (WHERE id LIKE 'AD-%')
            INTO v_total, v_ad
            FROM public.listings;
            SELECT count(*) INTO v_audit FROM public.audit_logs;

            IF v_total <> ${initialTotalListings} OR v_ad <> ${initialAdCount} OR v_audit <> ${initialAuditLogsCount} THEN
              RAISE EXCEPTION
                'Pre-commit cleanup check failed (expected listings=%, ad=%, audit_logs=%; actual listings=%, ad=%, audit_logs=%)',
                ${initialTotalListings}, ${initialAdCount}, ${initialAuditLogsCount},
                v_total, v_ad, v_audit;
            END IF;
          END;
          $$;

          COMMIT;
        `);
        console.log("CLEANUP_VERIFIED_OK deleted_ids=" + (verifiedIds.join(",") || "(audit-only)"));
      }

      if (verifiedHostUserId) {
        const { error: delUserErr } = await sbAdmin.auth.admin.deleteUser(verifiedHostUserId);
        assert.ifError(delUserErr);
        console.log("CLEANUP_AUTH_USER_OK id=" + verifiedHostUserId);
      }

      // Final invariants: baseline counts restored & all AD-* rows cryptographically identical
      const leftover = inspectRemainingSyntheticRecords(verifiedHostUserId);
      assert.equal(
        leftover.length,
        0,
        `Unexpected leftover synthetic records remain: ${JSON.stringify(leftover)}`
      );

      const finalAdDigest = computeAdListingsDigest();
      assert.equal(finalAdDigest, initialAdDigest, "AD-* records digest changed during test run!");

      const postCounts = runLocalPsql(`
        SELECT
          (SELECT count(*) FROM public.listings) || '|' ||
          (SELECT count(*) FROM public.listings WHERE id LIKE 'AD-%') || '|' ||
          (SELECT count(*) FROM public.audit_logs);
      `);
      assert.equal(
        postCounts,
        `${initialTotalListings}|${initialAdCount}|${initialAuditLogsCount}`,
        `Baseline counts were not restored cleanly (expected ${initialTotalListings}|${initialAdCount}|${initialAuditLogsCount}, got ${postCounts})`
      );
      console.log(
        `POST_CLEANUP_INVARIANTS_OK listings=${initialTotalListings} ad=${initialAdCount} audit_logs=${initialAuditLogsCount} digest_match=true`
      );
    } catch (err) {
      cleanupError = err;
      console.error("Cleanup/verification failure:", err);
    }

    if (primaryError) throw primaryError;
    if (cleanupError) throw cleanupError;
  }
}

main().catch((err) => {
  console.error("Phase 4 local integration runner failed:", err);
  process.exit(1);
});
