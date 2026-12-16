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
    return {
      shortCircuit: true,
      url: "data:text/javascript,export const NextResponse = { json: (body, init = {}) => ({ status: init.status || 200, body, headers: init.headers || {} }) };",
    };
  }
  if (specifier.startsWith("@/")) {
    let target = path.join(root, "src", specifier.slice(2));
    if (!target.endsWith(".js") && !target.endsWith(".mjs")) target += ".js";
    specifier = pathToFileURL(target).href;
  }
  return nextResolve(specifier, context);
}
`;

register("data:text/javascript;base64," + Buffer.from(loaderHookSource).toString("base64"));

const envServer = await import("@/lib/envServer");
const rateLimit = await import("@/lib/rateLimit");
const nextConfigModule = await import("../next.config.mjs");

test("1. envServer blocks local Supabase URLs in deployed Vercel runtime while preserving local Docker tests", () => {
  const saved = {
    VERCEL: process.env.VERCEL,
    VERCEL_ENV: process.env.VERCEL_ENV,
    SUPABASE_URL: process.env.SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  };

  try {
    process.env.SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";

    // Local runtime allowed
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    assert.equal(envServer.getServerSupabaseEnv().isConfigured, true);

    // Deployed Vercel runtime rejects 127.0.0.1
    process.env.VERCEL = "1";
    const vercelCfg = envServer.getServerSupabaseEnv();
    assert.equal(vercelCfg.isBlockedLocalInCloud, true);
    assert.equal(vercelCfg.isConfigured, false);
    assert.throws(() => envServer.assertServerSupabaseEnv(), /local Supabase URLs/i);

    // Cloud HTTPS URL succeeds on Vercel runtime
    process.env.SUPABASE_URL = "https://exampleproj.supabase.co";
    assert.equal(envServer.getServerSupabaseEnv().isConfigured, true);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("2. enforceRateLimit throttles excessive bursts per forwarded IP with 429 and Retry-After", () => {
  rateLimit.resetRateLimitStore();

  const makeIpReq = (ip) =>
    new Request("http://localhost:3000/api/auth", {
      method: "POST",
      headers: { "x-forwarded-for": ip },
    });

  for (let i = 0; i < 3; i++) {
    assert.equal(
      rateLimit.enforceRateLimit(makeIpReq("203.0.113.10"), { keyPrefix: "test", limit: 3, windowMs: 60000 }),
      null
    );
  }

  const blocked = rateLimit.enforceRateLimit(makeIpReq("203.0.113.10"), {
    keyPrefix: "test",
    limit: 3,
    windowMs: 60000,
  });
  assert.ok(blocked);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers["Retry-After"]) >= 1);

  // Separate IP remains unaffected
  assert.equal(
    rateLimit.enforceRateLimit(makeIpReq("203.0.113.99"), { keyPrefix: "test", limit: 3, windowMs: 60000 }),
    null
  );
});

test("3. next.config.mjs defines production security headers and valid .env.example template exists", async () => {
  const headersFn = nextConfigModule.default.headers;
  assert.equal(typeof headersFn, "function");
  const rules = await headersFn();
  const rootRule = rules.find((r) => r.source === "/:path*");
  assert.ok(rootRule);
  const keys = rootRule.headers.map((h) => h.key);
  assert.ok(keys.includes("X-Content-Type-Options"));
  assert.ok(keys.includes("X-Frame-Options"));
  assert.ok(keys.includes("Referrer-Policy"));
  assert.ok(keys.includes("Strict-Transport-Security"));

  const envExample = fs.readFileSync(path.join(root, ".env.example"), "utf8");
  for (const key of [
    "NEXT_PUBLIC_SUPABASE_URL=",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY=",
    "SITE_URL=",
    "SUPABASE_URL=",
    "SUPABASE_SERVICE_ROLE_KEY=",
    "AUTH_SECRET=",
    "ADMIN_EMAIL=",
    "ADMIN_PASSWORD=",
  ]) {
    assert.ok(envExample.includes(key), `.env.example missing ${key}`);
  }
  assert.ok(!envExample.includes("NEXT_PUBLIC_SITE_URL="), ".env.example must not reference obsolete NEXT_PUBLIC_SITE_URL");
  assert.ok(!/sb_secret_|postgres:postgres|eyJhbGciOi/i.test(envExample), ".env.example must contain placeholders only");
});

test("4. resolveAppBaseUrl prioritizes private SITE_URL and preserves request/Vercel/local fallbacks", async () => {
  const vendorSrc = fs.readFileSync(path.join(root, "src/lib/vendorOnboarding.js"), "utf8");
  assert.ok(vendorSrc.includes("process.env.SITE_URL"), "resolveAppBaseUrl must read private SITE_URL");
  assert.ok(!vendorSrc.includes("NEXT_PUBLIC_SITE_URL"), "vendorOnboarding.js must not reference NEXT_PUBLIC_SITE_URL");

  const { resolveAppBaseUrl } = await import("../src/lib/vendorOnboarding.js");
  const prevSiteUrl = process.env.SITE_URL;
  const prevAppUrl = process.env.APP_URL;
  const prevVercelUrl = process.env.VERCEL_URL;

  try {
    process.env.SITE_URL = "https://otz-own-the-zone.vercel.app/";
    process.env.APP_URL = "https://ignored-app-url.example";
    process.env.VERCEL_URL = "ignored-vercel.vercel.app";
    assert.equal(
      resolveAppBaseUrl(new Request("http://localhost:3000/api/vendor-submissions")),
      "https://otz-own-the-zone.vercel.app"
    );

    delete process.env.SITE_URL;
    delete process.env.APP_URL;
    assert.equal(
      resolveAppBaseUrl(new Request("https://preview.otz.example/api/admin")),
      "https://preview.otz.example"
    );

    process.env.VERCEL_URL = "otz-preview.vercel.app";
    assert.equal(resolveAppBaseUrl(null), "https://otz-preview.vercel.app");

    delete process.env.VERCEL_URL;
    assert.equal(resolveAppBaseUrl(null), "http://127.0.0.1:3000");
  } finally {
    if (prevSiteUrl === undefined) delete process.env.SITE_URL;
    else process.env.SITE_URL = prevSiteUrl;
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevVercelUrl === undefined) delete process.env.VERCEL_URL;
    else process.env.VERCEL_URL = prevVercelUrl;
  }
});
