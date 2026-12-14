import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isProduction, isValidUuid } from "@/lib/envServer";
import { getSupabaseServer, isServerSupabaseConfigured } from "@/lib/supabaseServer";
import {
  enforceCsrf,
  getSessionUser,
  isAdminOrOps,
  revokeAdminSessionsByEmail,
} from "@/lib/serverAuth";
import { parseListingsCsv } from "@/lib/csvParser";
import {
  bulkInsertListings,
  ListingConflictError,
  ListingNotFoundError,
  ListingsUnavailableError,
  ListingValidationError,
  updateListingModeration,
} from "@/lib/listingsRepository";

function isMissingDatabaseObjectError(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "");
  return (
    code === "42P01" ||
    code === "42883" ||
    code === "PGRST205" ||
    code === "PGRST202" ||
    /could not find the table/i.test(message) ||
    /could not find the function/i.test(message) ||
    /does not exist/i.test(message)
  );
}

function normalizeAdminAccountRecord(row) {
  const meta =
    row?.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? row.metadata
      : {};
  const rawState =
    typeof meta.account_state === "string" ? meta.account_state.trim().toLowerCase() : "";
  const hasDeletionTimestamp =
    typeof meta.deletion_requested_at === "string"
      ? meta.deletion_requested_at.trim().length > 0
      : Boolean(meta.deletion_requested_at);

  let state = "verified";
  if (rawState === "deletion_requested" || hasDeletionTimestamp) {
    state = "deletion_requested";
  } else if (rawState === "suspended") {
    state = "suspended";
  }

  return {
    id: row.id,
    email: row.email || null,
    name: row.full_name || row.name || row.email || String(row.id),
    company: row.company || "—",
    role: row.role || "brand",
    state,
    phone: row.phone || "—",
    created_at: row.created_at || null,
    deletion_requested_at: meta.deletion_requested_at || null,
    suspended_at: meta.suspended_at || null,
    restored_at: meta.restored_at || null,
  };
}

function normalizeAuditLogRecord(row) {
  return {
    id: row.id || null,
    actor_id: row.actor_id,
    action: row.action,
    entity: row.entity,
    entity_id: row.entity_id || null,
    before: row.before || null,
    after: row.after || null,
    metadata: row.metadata || {},
    timestamp: row.timestamp || row.created_at || null,
    created_at: row.created_at || row.timestamp || null,
  };
}

export async function GET(request) {
  try {
    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!isAdminOrOps(user)) {
      return NextResponse.json(
        { error: "Access Denied. Operations authorization required." },
        { status: 403 }
      );
    }

    if (isServerSupabaseConfigured()) {
      const supabase = getSupabaseServer();

      const [profilesRes, auditRes] = await Promise.all([
        supabase
          .from("profiles")
          .select("id, email, full_name, phone, company, role, metadata, created_at")
          .order("created_at", { ascending: false })
          .limit(200),
        supabase
          .from("audit_logs")
          .select("id, actor_id, action, entity, entity_id, before, after, metadata, timestamp, created_at")
          .order("created_at", { ascending: false })
          .limit(200),
      ]);

      let accountsAvailable = true;
      let accountsError = null;
      let accounts = [];
      if (profilesRes.error) {
        accountsAvailable = false;
        const missing = isMissingDatabaseObjectError(profilesRes.error);
        accountsError = missing
          ? "Account registry table (public.profiles) is not available in Supabase yet."
          : "Unable to load accounts from Supabase.";
        console.error("Admin GET profiles error:", profilesRes.error.message || profilesRes.error);
      } else {
        accounts = (Array.isArray(profilesRes.data) ? profilesRes.data : []).map(
          normalizeAdminAccountRecord
        );
      }

      let auditLogsAvailable = true;
      let auditLogsError = null;
      let auditLogs = [];
      if (auditRes.error) {
        auditLogsAvailable = false;
        const missing = isMissingDatabaseObjectError(auditRes.error);
        auditLogsError = missing
          ? "Audit logs table (public.audit_logs) is not available in Supabase yet."
          : "Unable to load audit logs from Supabase.";
        console.error("Admin GET audit_logs error:", auditRes.error.message || auditRes.error);
      } else {
        auditLogs = (Array.isArray(auditRes.data) ? auditRes.data : []).map(
          normalizeAuditLogRecord
        );
      }

      const bothNonMissingDbFailures =
        !accountsAvailable &&
        !auditLogsAvailable &&
        !isMissingDatabaseObjectError(profilesRes.error) &&
        !isMissingDatabaseObjectError(auditRes.error);

      if (bothNonMissingDbFailures) {
        return NextResponse.json(
          {
            error: "Database service unavailable while loading admin registry data.",
            accountsAvailable: false,
            accountsError,
            auditLogsAvailable: false,
            auditLogsError,
            accounts: [],
            auditLogs: [],
          },
          { status: 503 }
        );
      }

      return NextResponse.json({
        success: accountsAvailable && auditLogsAvailable,
        accounts,
        auditLogs,
        accountsAvailable,
        accountsError,
        auditLogsAvailable,
        auditLogsError,
      });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    // Development-only FileDb fallback
    const devAccounts = (db.get("accounts") || []).map((acc) => ({
      id: acc.id,
      email: acc.email || null,
      name: acc.name || acc.full_name || acc.email || String(acc.id),
      company: acc.company || "—",
      role: acc.role || "brand",
      state: acc.deletion_requested_at
        ? "deletion_requested"
        : acc.state === "suspended"
        ? "suspended"
        : acc.state || "verified",
      phone: acc.phone || "—",
      created_at: acc.created_at || null,
      deletion_requested_at: acc.deletion_requested_at || null,
      suspended_at: acc.suspended_at || null,
      restored_at: acc.restored_at || null,
    }));
    const devAuditLogs = [...(db.get("audit_logs") || [])]
      .sort((a, b) => new Date(b.timestamp || b.created_at || 0) - new Date(a.timestamp || a.created_at || 0))
      .map(normalizeAuditLogRecord);

    return NextResponse.json({
      success: true,
      accounts: devAccounts,
      auditLogs: devAuditLogs,
      accountsAvailable: true,
      accountsError: null,
      auditLogsAvailable: true,
      auditLogsError: null,
      source: "filedb",
    });
  } catch (error) {
    console.error("Admin GET API Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!isAdminOrOps(user)) {
      return NextResponse.json({ error: "Access Denied. Operations authorization required." }, { status: 403 });
    }

    let body;
    try {
      body = await request.json();
    } catch (_) {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }
    const { action } = body || {};

    // 1. APPROVE & PUBLISH LISTING (Section 7.2)
    if (action === "publish-listing") {
      const { id } = body;
      if (!id || (typeof id === "string" && !id.trim())) {
        return NextResponse.json({ error: "Listing ID is required" }, { status: 400 });
      }

      await updateListingModeration(
        id,
        { state: "published", verified: true, rejection_reason: null },
        user
      );

      return NextResponse.json({ success: true, message: "Listing approved and published." });
    }

    // 2. REJECT LISTING (Section 7.2)
    if (action === "reject-listing") {
      const { id, reason } = body;
      if (!id || (typeof id === "string" && !id.trim())) {
        return NextResponse.json({ error: "Listing ID is required" }, { status: 400 });
      }
      if (typeof reason !== "string" || !reason.trim()) {
        return NextResponse.json({ error: "Rejection reason is required" }, { status: 400 });
      }

      await updateListingModeration(
        id,
        { state: "rejected", verified: false, rejection_reason: reason.trim() },
        user
      );

      return NextResponse.json({ success: true, message: "Listing marked as rejected." });
    }

    // 3. TOGGLE ACCOUNT SUSPENSION (Section 8.3)
    if (action === "toggle-suspension") {
      const rawId = body?.accountId ?? body?.userId;
      const targetId = typeof rawId === "string" || typeof rawId === "number" ? String(rawId).trim() : "";
      if (!targetId) {
        return NextResponse.json({ error: "Account ID is required" }, { status: 400 });
      }
      if (targetId === String(user.id) || targetId === String(user.account_id)) {
        return NextResponse.json(
          { error: "Cannot suspend your own active administrator account." },
          { status: 400 }
        );
      }

      if (isServerSupabaseConfigured()) {
        if (!isValidUuid(targetId)) {
          return NextResponse.json({ error: "Invalid account ID format." }, { status: 400 });
        }

        const supabase = getSupabaseServer();
        const { data: rpcResult, error: rpcError } = await supabase.rpc(
          "otz_toggle_account_suspension_with_audit",
          {
            p_target_id: targetId,
            p_actor_id: String(user.id),
            p_actor_role: user.role,
          }
        );

        if (rpcError) {
          console.error(
            "Supabase toggle-suspension RPC error:",
            rpcError.code || "",
            rpcError.message || rpcError
          );
          const code = String(rpcError.code || "");
          if (code === "42501") {
            return NextResponse.json(
              { error: rpcError.message || "Permission denied for account suspension action." },
              { status: 403 }
            );
          }
          if (code === "P0002") {
            return NextResponse.json({ error: "Account not found" }, { status: 404 });
          }
          if (code === "22023") {
            return NextResponse.json(
              { error: rpcError.message || "Invalid account suspension state or request." },
              { status: 400 }
            );
          }
          if (isMissingDatabaseObjectError(rpcError)) {
            return NextResponse.json(
              { error: "Account suspension RPC is unavailable until database migrations are applied." },
              { status: 503 }
            );
          }
          return NextResponse.json(
            { error: "Failed to toggle account suspension state." },
            { status: 503 }
          );
        }

        const nextState =
          rpcResult && typeof rpcResult === "object" ? rpcResult.state : null;
        if (!nextState) {
          return NextResponse.json(
            { error: "Unexpected response from account suspension service." },
            { status: 503 }
          );
        }

        if (nextState === "suspended") {
          try {
            const { data: targetProfile } = await supabase
              .from("profiles")
              .select("email")
              .eq("id", targetId)
              .maybeSingle();
            if (targetProfile?.email) {
              await revokeAdminSessionsByEmail(targetProfile.email, "account_suspended");
            }
          } catch (_) {}
        }

        return NextResponse.json({
          success: true,
          accountId: targetId,
          previousState: rpcResult.previous_state || null,
          state: nextState,
          auditId: rpcResult.audit_id || null,
        });
      }

      if (isProduction()) {
        return NextResponse.json(
          { error: "Database service is not configured." },
          { status: 503 }
        );
      }

      // Development-only FileDb fallback
      const account = db.find("accounts", "id", targetId);
      if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });

      if (String(account.role || "").toLowerCase() === "admin" && String(user.role || "").toLowerCase() !== "admin") {
        return NextResponse.json(
          { error: "Only administrators may suspend or restore administrator accounts." },
          { status: 403 }
        );
      }
      if (account.state === "deletion_requested" || account.deletion_requested_at) {
        return NextResponse.json(
          { error: "Cannot suspend or restore an account with an active deletion request." },
          { status: 400 }
        );
      }

      const prevState = account.state || "verified";
      const newState = prevState === "suspended" ? "verified" : "suspended";
      db.update("accounts", "id", targetId, { state: newState });

      db.insert("audit_logs", {
        actor_id: user.id,
        action: newState === "suspended" ? "suspend_account" : "restore_account",
        entity: "accounts",
        entity_id: targetId,
        before: { state: prevState, role: account.role || "brand" },
        after: { state: newState, role: account.role || "brand" },
        timestamp: new Date().toISOString(),
      });

      return NextResponse.json({ success: true, accountId: targetId, previousState: prevState, state: newState });
    }

    // 4. CSV BULK IMPORT (Section 8.1)
    if (action === "import-csv") {
      const { csvText } = body;
      if (typeof csvText !== "string" || !csvText.trim()) {
        return NextResponse.json({ error: "CSV data is empty" }, { status: 400 });
      }

      const parsed = parseListingsCsv(csvText);
      if (!parsed.valid) {
        return NextResponse.json(
          {
            error: parsed.error || "CSV validation failed.",
            importedCount: 0,
            rowsParsed: parsed.rowsParsed,
            errorRows: parsed.errorRows,
          },
          { status: 400 }
        );
      }

      const inserted = await bulkInsertListings(parsed.rows, user);

      return NextResponse.json({
        success: true,
        importedCount: inserted.length,
        rowsParsed: parsed.rowsParsed,
        errorRows: [],
      });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error) {
    if (error instanceof ListingValidationError) {
      return NextResponse.json(
        {
          error: error.message,
          importedCount: 0,
          errorRows: [{ row: null, error: error.message }],
        },
        { status: 400 }
      );
    }
    if (error instanceof ListingNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof ListingConflictError) {
      const conflictIds = error.details?.conflictingIds || [];
      return NextResponse.json(
        {
          error: error.message,
          importedCount: 0,
          errorRows: conflictIds.map((conflictId) => ({
            row: null,
            error: `Listing ID "${conflictId}" already exists in database.`,
          })),
        },
        { status: 409 }
      );
    }
    if (error instanceof ListingsUnavailableError || error?.status === 503) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error("Admin POST API Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
