import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";

const { loadEnvConfig } = nextEnv;

const ALLOWED_PRIVILEGED_ROLES = new Set(["admin", "ops"]);

export function parseCliArgs(argv) {
  const args = {
    email: "",
    role: "",
    confirm: false,
    allowRemote: false,
    expectedProjectRef: "",
  };
  let seenEmail = false;
  let seenRole = false;
  let seenExpectedRef = false;

  for (const token of argv) {
    if (typeof token !== "string" || !token.trim()) {
      throw new Error("Empty CLI argument is not permitted.");
    }
    if (token === "--email" || token === "--role" || token === "--expected-project-ref") {
      throw new Error(
        `Flag "${token}" requires "--key=value" syntax (space-separated values are rejected).`
      );
    }
    if (token.startsWith("--email=")) {
      if (seenEmail) throw new Error("Duplicate --email flag is not permitted.");
      const val = token.slice(8).trim().toLowerCase();
      if (!val) throw new Error("Flag --email= requires a non-empty email address.");
      args.email = val;
      seenEmail = true;
    } else if (token.startsWith("--role=")) {
      if (seenRole) throw new Error("Duplicate --role flag is not permitted.");
      const val = token.slice(7).trim().toLowerCase();
      if (!val) throw new Error("Flag --role= requires an explicit role (admin or ops).");
      args.role = val;
      seenRole = true;
    } else if (token.startsWith("--expected-project-ref=")) {
      if (seenExpectedRef) throw new Error("Duplicate --expected-project-ref flag is not permitted.");
      const val = token.slice(23).trim().toLowerCase();
      if (!val) throw new Error("Flag --expected-project-ref= requires a non-empty project ref.");
      args.expectedProjectRef = val;
      seenExpectedRef = true;
    } else if (token === "--confirm") {
      args.confirm = true;
    } else if (token === "--allow-remote") {
      args.allowRemote = true;
    } else {
      throw new Error(
        `Unrecognized or malformed argument "${token}". Usage: node scripts/provision-admin-claim.mjs --email=<user@domain> --role=admin|ops [--confirm] [--allow-remote --expected-project-ref=<ref>]`
      );
    }
  }
  return args;
}

export function isLocalSupabaseUrl(url) {
  try {
    const parsed = new URL(url);
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function extractSupabaseProjectRef(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    const match = host.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

export function isMissingProfilesTableError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const message = String(error.message || "");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    /could not find the table/i.test(message)
  );
}

export async function findAuthUserByEmail(supabase, targetEmail) {
  const normalizedTarget = String(targetEmail || "").trim().toLowerCase();
  const matches = [];
  let page = 1;
  const perPage = 200;

  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed to list Supabase Auth users: ${error.message}`);
    }
    const users = data?.users || [];
    for (const u of users) {
      if ((u.email || "").trim().toLowerCase() === normalizedTarget) {
        matches.push(u);
      }
    }
    if (users.length < perPage || users.length === 0) {
      break;
    }
    page += 1;
  }

  if (matches.length === 0) return null;
  if (matches.length > 1) {
    throw new Error(
      `Ambiguous Supabase Auth accounts for email "${normalizedTarget}": found ${matches.length} matching users (${matches.map((u) => u.id).join(", ")}).`
    );
  }
  return matches[0];
}

export async function runProvisionAdminClaim({
  argv = [],
  env = process.env,
  createSupabaseClient = createClient,
  logger = console,
} = {}) {
  const opts = parseCliArgs(argv);
  if (!opts.email || !opts.role) {
    throw new Error(
      "Usage: node scripts/provision-admin-claim.mjs --email=<user@domain> --role=admin|ops [--confirm] [--allow-remote --expected-project-ref=<ref>]"
    );
  }
  if (!ALLOWED_PRIVILEGED_ROLES.has(opts.role)) {
    throw new Error(`Unsupported privileged role "${opts.role}". Allowed values: admin, ops.`);
  }

  const supabaseUrl = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

  if (!supabaseUrl || !serviceKey) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
  }

  const isLocal = isLocalSupabaseUrl(supabaseUrl);
  if (!isLocal && !opts.allowRemote) {
    throw new Error(
      `Refusing to target non-local Supabase URL (${supabaseUrl}) without explicit --allow-remote flag.`
    );
  }

  if (!isLocal) {
    let parsedRemote;
    try {
      parsedRemote = new URL(supabaseUrl);
    } catch {
      throw new Error(`Invalid Supabase URL: ${supabaseUrl}`);
    }
    if (parsedRemote.protocol !== "https:") {
      throw new Error(`Refusing non-HTTPS remote Supabase URL (${supabaseUrl}). HTTPS is required.`);
    }
  }

  if (opts.allowRemote) {
    if (!opts.expectedProjectRef) {
      throw new Error(
        "Refusing --allow-remote without explicit --expected-project-ref=<ref> guard."
      );
    }
    if (!isLocal) {
      const targetProjectRef = extractSupabaseProjectRef(supabaseUrl);
      if (!targetProjectRef || targetProjectRef !== opts.expectedProjectRef) {
        throw new Error(
          `Remote Supabase project ref mismatch: expected "${opts.expectedProjectRef}", target URL resolved to "${targetProjectRef || "unrecognized"}".`
        );
      }
    }
  }

  const supabase = createSupabaseClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const user = await findAuthUserByEmail(supabase, opts.email);
  if (!user) {
    throw new Error(`No Supabase Auth user found for email "${opts.email}".`);
  }

  const isConfirmed = Boolean(user.email_confirmed_at || user.confirmed_at);
  if (!isConfirmed) {
    throw new Error(
      `Refusing to provision "${opts.role}" on unconfirmed email "${opts.email}". Confirm the email first.`
    );
  }

  if (!opts.confirm) {
    const dryRunResult = {
      mode: "dry-run",
      targetUrl: supabaseUrl,
      userId: user.id,
      email: opts.email,
      currentAppMetadataRole: user.app_metadata?.role || null,
      requestedRole: opts.role,
      message: "Pass --confirm to apply app_metadata.role and sync public.profiles.role if present.",
    };
    logger.log(JSON.stringify(dryRunResult));
    return dryRunResult;
  }

  // Preflight public.profiles lookup BEFORE mutating auth.users app_metadata
  const { data: existingProfile, error: profFetchErr } = await supabase
    .from("profiles")
    .select("id")
    .eq("id", user.id)
    .maybeSingle();

  let profilesTableMissing = false;
  if (profFetchErr) {
    if (!isMissingProfilesTableError(profFetchErr)) {
      throw new Error(
        `Preflight public.profiles lookup failed (Auth user not mutated): ${profFetchErr.message || profFetchErr.code || "unknown error"}`
      );
    }
    profilesTableMissing = true;
  }

  const nextAppMetadata = { ...(user.app_metadata || {}), role: opts.role };
  const { error: updateAuthErr } = await supabase.auth.admin.updateUserById(user.id, {
    app_metadata: nextAppMetadata,
  });
  if (updateAuthErr) {
    throw new Error(`Failed to update auth.users app_metadata: ${updateAuthErr.message}`);
  }

  let profileSynced = false;
  if (!profilesTableMissing && existingProfile) {
    const { error: profUpdateErr } = await supabase
      .from("profiles")
      .update({ role: opts.role, updated_at: new Date().toISOString() })
      .eq("id", user.id);
    if (profUpdateErr) {
      throw new Error(`app_metadata updated, but public.profiles sync failed: ${profUpdateErr.message}`);
    }
    profileSynced = true;
  }

  const appliedResult = {
    mode: "applied",
    userId: user.id,
    email: opts.email,
    appMetadataRole: opts.role,
    profileSynced,
    profilesTableMissing,
  };
  logger.log(JSON.stringify(appliedResult));
  return appliedResult;
}

async function main() {
  loadEnvConfig(process.cwd(), false);
  await runProvisionAdminClaim({ argv: process.argv.slice(2) });
}

const isCliEntrypoint =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isCliEntrypoint) {
  main().catch((err) => {
    console.error("Admin provisioning failed:", err.message || err);
    process.exit(1);
  });
}
