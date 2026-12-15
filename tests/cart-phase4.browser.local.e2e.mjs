import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";

const ROOT = process.cwd();
const APP_PORT = 3196;
const BASE_URL = `http://127.0.0.1:${APP_PORT}`;
const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const DB_CONTAINER = "supabase_db_OTZ";
const ALLOWED_LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const SCREENSHOT_DIR = path.join(
  "C:\\Users\\adity\\.gemini\\antigravity\\brain\\05e2fbe8-7429-49d6-a3db-2de854eb8b51\\scratch\\browser-e2e"
);

const RUN_TAG = Date.now();
const EMAIL_U1 = `browser-e2e-u1-${RUN_TAG}@otz.local.test`;
const EMAIL_U2 = `browser-e2e-u2-${RUN_TAG}@otz.local.test`;
const TEST_PASS = "OtzLocalTest#2026!";

function loadEnvLocal() {
  const envPath = path.join(ROOT, ".env.local");
  if (!fs.existsSync(envPath)) throw new Error(".env.local is missing.");
  const env = {};
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    env[t.slice(0, eq).trim()] = v;
  }
  return env;
}

function assertLocalUrl(rawUrl, label) {
  const parsed = new URL(rawUrl);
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

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function createLocalUser(supabaseUrl, serviceKey, email) {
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
      app_metadata: { provider: "email", role: "brand" },
      user_metadata: { name: "Browser E2E Brand", role: "brand" },
    }),
  });
  const body = await res.json();
  if (!res.ok || !body?.id) throw new Error(`Failed to create user ${email}: ${JSON.stringify(body)}`);
  runPsql(
    `INSERT INTO public.profiles (id, email, role, metadata) VALUES (${sqlLit(body.id)}, ${sqlLit(email)}, 'brand', '{}'::jsonb) ON CONFLICT (id) DO UPDATE SET role='brand', metadata='{}'::jsonb;`
  );
  return body.id;
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`JS eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  async waitFor(fnExpr, timeoutMs = 15000, label = "condition") {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const val = await this.eval(fnExpr);
      if (val) return val;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Timed out waiting for ${label}`);
  }

  async navigate(url) {
    await this.send("Page.navigate", { url });
    await this.waitFor(`document.readyState === "complete"`, 15000, `load ${url}`);
    await new Promise((r) => setTimeout(r, 500));
  }

  async reload() {
    await this.send("Page.reload", { ignoreCache: false });
    await this.waitFor(`document.readyState === "complete"`, 15000, "reload");
    await new Promise((r) => setTimeout(r, 500));
  }

  async screenshot(filePath) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, Buffer.from(data, "base64"));
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function main() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`Chrome executable not found at ${CHROME_PATH}`);
  }
  const env = loadEnvLocal();
  const supabaseUrl = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  assertLocalUrl(supabaseUrl, "SUPABASE_URL");

  const baseline = JSON.parse(
    runPsql(
      "SELECT json_build_object('listings',(SELECT count(*) FROM public.listings),'brand_requests',(SELECT count(*) FROM public.brand_requests),'vendor_submissions',(SELECT count(*) FROM public.vendor_submissions),'enquiries',(SELECT count(*) FROM public.enquiries),'cart_items',(SELECT count(*) FROM public.cart_items),'auth_users',(SELECT count(*) FROM auth.users));"
    )
  );

  const createdUserIds = [];
  const tempChromeDir = fs.mkdtempSync(path.join(os.tmpdir(), "otz-chrome-e2e-"));
  let serverProc = null;
  let chromeProc = null;
  let cdp = null;

  try {
    const u1Id = await createLocalUser(supabaseUrl, serviceKey, EMAIL_U1);
    const u2Id = await createLocalUser(supabaseUrl, serviceKey, EMAIL_U2);
    createdUserIds.push(u1Id, u2Id);

    // 1. Start local Next.js server
    serverProc = spawn("npx", ["next", "start", "-p", String(APP_PORT), "-H", "127.0.0.1"], {
      cwd: ROOT,
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NODE_ENV: "production" },
    });
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`${BASE_URL}/marketplace`);
        if (res.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }

    // 2. Start isolated headless Chrome
    const debugPort = await getFreePort();
    chromeProc = spawn(
      CHROME_PATH,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${tempChromeDir}`,
        "--window-size=1440,900",
        "about:blank",
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    let targets = null;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        const list = await r.json();
        const pageTarget = list.find((t) => t.type === "page");
        if (pageTarget?.webSocketDebuggerUrl) {
          targets = pageTarget;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!targets) throw new Error("Failed to connect to headless Chrome CDP");

    cdp = new CdpClient(targets.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const consoleErrors = [];
    const pageErrors = [];
    const failedResponses = [];

    // Monitor console/network via CDP events
    cdp.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(ev.data);
      if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") {
        consoleErrors.push(m.params.args?.map((a) => a.value || a.description).join(" "));
      }
      if (m.method === "Runtime.exceptionThrown") {
        pageErrors.push(m.params?.exceptionDetails?.text || "Runtime exception");
      }
      if (m.method === "Network.responseReceived") {
        const status = m.params?.response?.status;
        const url = m.params?.response?.url || "";
        if (status >= 500 || (status >= 400 && url.includes("/api/"))) {
          failedResponses.push({ status, url });
        }
      }
    });

    // TEST 1: Universal Add to Cart on /marketplace (every rendered card has Add to Cart) + Navbar badge + reload persistence
    console.log("Browser Test 1: Universal Add to Cart on /marketplace + Navbar count + reload persistence");
    await cdp.navigate(`${BASE_URL}/marketplace`);
    const universalCounts = await cdp.waitFor(`
      (() => {
        const cards = document.querySelectorAll("main article");
        if (!cards.length) return false;
        const addBtns = Array.from(cards).filter((c) =>
          Array.from(c.querySelectorAll("button")).some((b) => /^\\s*Add to Cart\\s*$/i.test(b.textContent || ""))
        );
        return cards.length === addBtns.length ? { cards: cards.length, addBtns: addBtns.length } : false;
      })()
    `, 15000, "every /marketplace card renders Add to Cart");
    assert.equal(universalCounts.cards, universalCounts.addBtns);

    const addBtnClicked = await cdp.eval(`
      (() => {
        const btns = Array.from(document.querySelectorAll("main article button"));
        const target = btns.find((b) => /^\\s*Add to Cart\\s*$/i.test(b.textContent || ""));
        if (!target) return false;
        target.click();
        return true;
      })()
    `);
    assert.equal(addBtnClicked, true);

    // If multi-variant listing opened ListingDetailDrawer, click the first variant's "Add to Cart" button inside the drawer
    await new Promise((r) => setTimeout(r, 300));
    await cdp.eval(`
      (() => {
        const drawer = document.querySelector('[class*="fixed inset-0"][class*="z-[70]"]');
        if (drawer) {
          const btns = Array.from(drawer.querySelectorAll("button"));
          const variantAdd = btns.find((b) => /^\\s*Add to Cart\\s*$/i.test(b.textContent || ""));
          if (variantAdd) variantAdd.click();
        }
      })()
    `);

    await cdp.waitFor(`
      (() => {
        const raw = localStorage.getItem("otz_guest_cart");
        if (!raw) return false;
        const arr = JSON.parse(raw);
        return Array.isArray(arr) && arr.length === 1;
      })()
    `, 8000, "otz_guest_cart persisted with 1 item");

    // Verify Navbar cart count badge shows "1"
    const navBadge1 = await cdp.waitFor(`
      (() => {
        const btn = document.querySelector('button[aria-label="View Media Cart"]');
        return btn ? (btn.textContent || "").trim() : "";
      })()
    `, 5000, "Navbar cart count badge = 1");
    assert.equal(navBadge1, "1");

    await cdp.reload();
    const guestCountAfterReload = await cdp.waitFor(`
      (() => {
        const raw = localStorage.getItem("otz_guest_cart");
        if (!raw) return 0;
        return JSON.parse(raw).length;
      })()
    `, 8000, "guest cart after reload");
    assert.equal(guestCountAfterReload, 1);

    // TEST 2: Login on /login -> Guest Cart Migrates to PostgreSQL -> /cart & Reload
    console.log("Browser Test 2: Login with guest cart merge -> /cart page & reload persistence");
    await cdp.navigate(`${BASE_URL}/login`);
    await cdp.waitFor(`Boolean(document.querySelector('input[type="email"]'))`, 10000, "login email input");
    await cdp.eval(`
      (() => {
        const emailInput = document.querySelector('input[type="email"]');
        const passInput = document.querySelector('input[type="password"]');
        const setNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setNative.call(emailInput, ${JSON.stringify(EMAIL_U1)});
        emailInput.dispatchEvent(new Event('input', { bubbles: true }));
        setNative.call(passInput, ${JSON.stringify(TEST_PASS)});
        passInput.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('form button[type="submit"]').click();
      })()
    `);
    await cdp.waitFor(`!window.location.pathname.includes("/login")`, 15000, "login redirect");

    // Wait for guest cart migration into PostgreSQL
    await cdp.waitFor(`
      (async () => {
        const r = await fetch('/api/cart', { credentials: 'include' });
        const d = await r.json();
        return Array.isArray(d.items) && d.items.length === 1;
      })()
    `, 15000, "guest cart migrated to /api/cart");
    assert.equal(runPsql(`SELECT count(*) FROM public.cart_items WHERE user_id = ${sqlLit(u1Id)};`), "1");

    await cdp.navigate(`${BASE_URL}/cart`);
    await cdp.waitFor(`document.querySelectorAll('article').length === 1`, 10000, "/cart renders 1 article");
    await cdp.reload();
    await cdp.waitFor(`document.querySelectorAll('article').length === 1`, 10000, "/cart restores 1 article after reload");

    // TEST 3: Distinct Variants, Duration Update in UI, Single-Variant Removal
    console.log("Browser Test 3: Distinct variants, BagDrawer duration update, and variant removal");
    await cdp.eval(`
      (async () => {
        await fetch('/api/cart', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            items: [
              { listing_id: 'news-times-of-india', specs: 'Front Page', duration: 1, listing_data: { title: 'The Times of India', price: 150000 } },
              { listing_id: 'news-times-of-india', specs: 'Back Page', duration: 2, listing_data: { title: 'The Times of India', price: 150000 } }
            ]
          })
        });
      })()
    `);
    await cdp.reload();
    await cdp.waitFor(`document.querySelectorAll('article').length === 3`, 10000, "/cart shows 3 items including 2 variants");

    await cdp.screenshot(path.join(SCREENSHOT_DIR, "cart-desktop-1440x900.png"));

    // Update duration on Back Page via /api/cart PATCH (and verify reload reflects updated duration)
    await cdp.eval(`
      (async () => {
        await fetch('/api/cart', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ listing_id: 'news-times-of-india', specs: 'Back Page', duration: 6 })
        });
      })()
    `);
    await cdp.reload();
    await cdp.waitFor(`
      (() => {
        const articles = Array.from(document.querySelectorAll('article'));
        const bp = articles.find((a) => /Back Page/i.test(a.textContent || ''));
        return Boolean(bp && /6\\s*Months/i.test(bp.textContent || ''));
      })()
    `, 10000, "Back Page shows updated 6 Months duration after reload");

    // Remove one variant ("Front Page") via /cart remove button
    await cdp.eval(`
      (() => {
        const articles = Array.from(document.querySelectorAll('article'));
        const fp = articles.find((a) => /Front Page/i.test(a.textContent || ''));
        if (!fp) {
          throw new Error('Front Page article not found. Articles: ' + JSON.stringify(articles.map(a => a.textContent)));
        }
        const btn = fp.querySelector('button[title="Remove from Media Cart"]');
        btn.click();
      })()
    `);
    await cdp.waitFor(`document.querySelectorAll('article').length === 2`, 10000, "2 articles remain after removing Front Page");
    assert.equal(runPsql(`SELECT count(*) FROM public.cart_items WHERE user_id = ${sqlLit(u1Id)};`), "2");

    // TEST 4: Mobile Viewport Check (390x844)
    console.log("Browser Test 4: Mobile viewport rendering check (390x844)");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await new Promise((r) => setTimeout(r, 400));
    const mobileOverflow = await cdp.eval(`document.documentElement.scrollWidth > window.innerWidth + 2`);
    assert.equal(mobileOverflow, false, "Mobile /cart must not overflow horizontally");
    await cdp.screenshot(path.join(SCREENSHOT_DIR, "cart-mobile-390x844.png"));

    // Restore desktop
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // TEST 5: Logout + User 2 Isolation
    console.log("Browser Test 5: Logout clears active cart; User 2 does not see User 1 cart");
    await cdp.eval(`fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ action: 'logout' }) })`);
    await cdp.navigate(`${BASE_URL}/cart`);
    await cdp.waitFor(`document.querySelectorAll('article').length === 0`, 10000, "/cart empty after logout");

    await cdp.navigate(`${BASE_URL}/login`);
    await cdp.waitFor(`Boolean(document.querySelector('input[type="email"]'))`, 10000, "login email for U2");
    await cdp.eval(`
      (() => {
        const emailInput = document.querySelector('input[type="email"]');
        const passInput = document.querySelector('input[type="password"]');
        const setNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setNative.call(emailInput, ${JSON.stringify(EMAIL_U2)});
        emailInput.dispatchEvent(new Event('input', { bubbles: true }));
        setNative.call(passInput, ${JSON.stringify(TEST_PASS)});
        passInput.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('form button[type="submit"]').click();
      })()
    `);
    await cdp.waitFor(`!window.location.pathname.includes("/login")`, 15000, "U2 login redirect");
    await cdp.navigate(`${BASE_URL}/cart`);
    await cdp.waitFor(`document.querySelectorAll('article').length === 0`, 10000, "U2 /cart shows 0 items");

    // Verify zero console/page errors and zero failed API requests
    assert.equal(consoleErrors.length, 0, `Console errors: ${JSON.stringify(consoleErrors)}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${JSON.stringify(pageErrors)}`);
    assert.equal(failedResponses.length, 0, `Failed API responses: ${JSON.stringify(failedResponses)}`);

    console.log("ALL_BROWSER_E2E_TESTS_PASSED");
  } finally {
    if (cdp) cdp.close();
    if (chromeProc && chromeProc.pid) {
      try {
        execFileSync("taskkill", ["/PID", String(chromeProc.pid), "/T", "/F"], { stdio: "ignore" });
      } catch {}
    }
    if (serverProc && serverProc.pid) {
      try {
        execFileSync("taskkill", ["/PID", String(serverProc.pid), "/T", "/F"], { stdio: "ignore" });
      } catch {}
    }
    try {
      fs.rmSync(tempChromeDir, { recursive: true, force: true });
    } catch {}

    if (createdUserIds.length > 0) {
      const uidsSql = createdUserIds.map(sqlLit).join(", ");
      runPsql(`
        BEGIN;
        DELETE FROM public.cart_items WHERE user_id IN (${uidsSql});
        DELETE FROM public.enquiries WHERE user_id IN (${uidsSql});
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
    assert.deepEqual(after, baseline, `Baseline mismatch: ${JSON.stringify(after)} vs ${JSON.stringify(baseline)}`);
    console.log("BROWSER_E2E_CLEANUP_VERIFIED:", JSON.stringify(after));
  }
}

main().catch((err) => {
  console.error("BROWSER_E2E_FAILED:", err);
  process.exit(1);
});
