import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSupabaseServer, isServerSupabaseConfigured } from "@/lib/supabaseServer";
import { enforceCsrf, getSessionUser, isAdminOrOps } from "@/lib/serverAuth";
import { enforceRateLimit } from "@/lib/rateLimit";
import { buildOwnerOrFilter, isProduction, isValidUuid } from "@/lib/env";
import { enrichInquiriesWithProfileContacts } from "@/lib/inquiryContactEnrichment";

export const dynamic = "force-dynamic";

const ALLOWED_BRAND_REQUEST_STATUSES = new Set([
  "New",
  "Contacted",
  "Proposal Shared",
  "In Review",
  "Approved",
  "Confirmed",
  "Archived",
]);

function normalizeBrandRequestRow(row) {
  if (!row || typeof row !== "object") return row;
  const rawStatus = typeof row.status === "string" ? row.status.trim() : "New";
  const normalizedStatus = rawStatus.toLowerCase() === "new" ? "New" : rawStatus || "New";
  return {
    ...row,
    status: normalizedStatus,
  };
}

// GET: Authenticated Administrator & Ops access (all) or User access (own requests)
export async function GET(request) {
  try {
    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const isAdmin = isAdminOrOps(user);

    if (isServerSupabaseConfigured()) {
      const supabase = getSupabaseServer();
      const orFilter = !isAdmin ? buildOwnerOrFilter(user, "email") : null;
      if (!isAdmin && !orFilter) {
        return NextResponse.json({ success: true, brand_requests: [], requests: [] });
      }

      const PAGE_SIZE = 1000;
      const allRequests = [];
      let offset = 0;

      while (true) {
        let query = supabase
          .from("brand_requests")
          .select("*")
          .order("created_at", { ascending: false })
          .range(offset, offset + PAGE_SIZE - 1);

        if (!isAdmin && orFilter) {
          query = query.or(orFilter);
        }

        const { data: pageRows, error: sbError } = await query;

        if (sbError) {
          console.error("Supabase GET brand_requests error:", sbError.message || sbError);
          return NextResponse.json(
            { error: "Failed to load brand requests." },
            { status: 500 }
          );
        }

        const batch = Array.isArray(pageRows) ? pageRows : [];
        allRequests.push(...batch);
        if (batch.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
      }

      const enrichedRequests = isAdmin
        ? await enrichInquiriesWithProfileContacts(supabase, allRequests, {
            name: "name",
            email: "email",
            phone: "phone",
            company: "company_name",
          })
        : allRequests;

      const normalized = enrichedRequests.map(normalizeBrandRequestRow);
      return NextResponse.json({
        success: true,
        brand_requests: normalized,
        requests: normalized,
      });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    // Development-only FileDb fallback
    let requests = db.get("brand_requests") || [];
    if (!isAdmin) {
      requests = requests.filter((r) => r.user_id === user.id || r.email === user.email);
    }

    const sorted = [...requests].sort(
      (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
    );

    return NextResponse.json({
      success: true,
      brand_requests: sorted,
      requests: sorted,
    });
  } catch (error) {
    console.error("GET Brand Requests Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST: Public submission of Brand Media Request forms
export async function POST(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "brand_requests:post",
      limit: 30,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const sessionUser = await getSessionUser(request);
    const body = await request.json();
    const {
      name,
      company,
      company_name,
      phone,
      email,
      media_channel,
      selectedMedia,
      request_details,
      status,
      admin_notes,
    } = body;

    const isAdmin = isAdminOrOps(sessionUser);
    // Derive user_id strictly from verified session (never trust client-supplied user_id)
    const finalUserId =
      sessionUser && isValidUuid(sessionUser.id) ? sessionUser.id : null;

    const finalName = (name || sessionUser?.name || "").trim();
    const finalCompany = (company_name || company || sessionUser?.company || "").trim();
    const finalPhone = (phone || sessionUser?.phone || "").trim();
    const finalEmail = (email || sessionUser?.email || "").trim().toLowerCase();
    const finalMediaChannel = (media_channel || selectedMedia || "").trim();
    const finalRequestDetails =
      request_details && typeof request_details === "object" ? request_details : {};
    const finalStatus =
      isAdmin && status && ALLOWED_BRAND_REQUEST_STATUSES.has(status) ? status.trim() : "New";
    const finalAdminNotes = isAdmin && admin_notes ? admin_notes : null;

    // Validation
    if (!finalName) {
      return NextResponse.json({ error: "Full Name is required" }, { status: 400 });
    }
    if (!finalCompany) {
      return NextResponse.json(
        { error: "Company / Organisation name is required" },
        { status: 400 }
      );
    }
    if (!finalPhone || !/^\d{7,15}$/.test(finalPhone.replace(/\D/g, ""))) {
      return NextResponse.json(
        { error: "A valid contact phone number is required" },
        { status: 400 }
      );
    }
    if (!finalEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(finalEmail)) {
      return NextResponse.json({ error: "A valid email address is required" }, { status: 400 });
    }
    if (!finalMediaChannel) {
      return NextResponse.json(
        { error: "Media channel vertical is required" },
        { status: 400 }
      );
    }

    if (isServerSupabaseConfigured()) {
      const supabase = getSupabaseServer();
      const insertPayload = {
        user_id: finalUserId,
        name: finalName,
        company_name: finalCompany,
        phone: finalPhone,
        email: finalEmail,
        media_channel: finalMediaChannel,
        request_details: finalRequestDetails,
        status: finalStatus,
      };
      if (finalAdminNotes) {
        insertPayload.admin_notes = finalAdminNotes;
      }

      const { data: sbData, error: sbError } = await supabase
        .from("brand_requests")
        .insert([insertPayload])
        .select();

      if (sbError || !sbData || sbData.length === 0) {
        console.error("Supabase brand_requests insert error:", sbError?.message || sbError);
        return NextResponse.json(
          { error: "Unable to submit your proposal request. Please try again." },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        id: sbData[0].id,
        message:
          "Inquiry Submitted. An OTZ media specialist will share custom availability and rate cards within 24 hours.",
      });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    // Development-only FileDb persistence
    const record = db.insert("brand_requests", {
      user_id: finalUserId,
      name: finalName,
      company_name: finalCompany,
      phone: finalPhone,
      email: finalEmail,
      media_channel: finalMediaChannel,
      request_details: finalRequestDetails,
      status: finalStatus,
      admin_notes: finalAdminNotes,
    });

    try {
      db.insert("audit_logs", {
        actor_id: finalUserId || "public_brand",
        action: "brand_media_request_submission",
        entity: "brand_requests",
        after: {
          id: record?.id || "brq",
          company_name: finalCompany,
          media_channel: finalMediaChannel,
        },
        timestamp: new Date().toISOString(),
      });
    } catch (_) {}

    return NextResponse.json({
      success: true,
      id: record?.id,
      message:
        "Inquiry Submitted. An OTZ media specialist will share custom availability and rate cards within 24 hours.",
    });
  } catch (error) {
    console.error("POST Brand Request Error:", error.message || error);
    return NextResponse.json(
      { error: "Unable to submit your proposal request. Please try again." },
      { status: 500 }
    );
  }
}

// PUT: Admin update of brand request status / admin notes
export async function PUT(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!isAdminOrOps(user)) {
      return NextResponse.json(
        { error: "Access Denied. Administrator authorization required." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { id, status, admin_notes, notes } = body;

    if (!id) {
      return NextResponse.json({ error: "Brand Request ID is required" }, { status: 400 });
    }

    const updates = {};
    if (status !== undefined) {
      if (!ALLOWED_BRAND_REQUEST_STATUSES.has(status)) {
        return NextResponse.json({ error: "Invalid brand request status." }, { status: 400 });
      }
      updates.status = status;
    }
    if (admin_notes !== undefined) updates.admin_notes = admin_notes;
    if (notes !== undefined && admin_notes === undefined) updates.admin_notes = notes;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No valid fields to update." }, { status: 400 });
    }

    if (isServerSupabaseConfigured()) {
      if (!isValidUuid(id)) {
        return NextResponse.json({ error: "Invalid brand request ID format." }, { status: 400 });
      }

      const supabase = getSupabaseServer();
      const { data: sbUpdated, error: sbErr } = await supabase
        .from("brand_requests")
        .update(updates)
        .eq("id", id)
        .select();

      if (sbErr) {
        console.error("Supabase brand_requests update error:", sbErr.message || sbErr);
        return NextResponse.json({ error: "Failed to update brand request." }, { status: 500 });
      }

      if (!sbUpdated || sbUpdated.length === 0) {
        return NextResponse.json({ error: "Brand request not found" }, { status: 404 });
      }

      try {
        await supabase.from("audit_logs").insert([
          {
            actor_id: String(user.id),
            action: "update_brand_request",
            entity: "brand_requests",
            entity_id: String(id),
            before: null,
            after: updates,
          },
        ]);
      } catch (_) {}

      return NextResponse.json({
        success: true,
        brand_request: normalizeBrandRequestRow(sbUpdated[0]),
      });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const existing = db.find("brand_requests", "id", id);
    if (!existing) {
      return NextResponse.json({ error: "Brand request not found" }, { status: 404 });
    }

    const localUpdated = db.update("brand_requests", "id", id, updates);

    try {
      db.insert("audit_logs", {
        actor_id: user.id,
        action: "update_brand_request",
        entity: "brand_requests",
        before: { id, status: existing.status },
        after: {
          id,
          status: updates.status || existing.status,
          admin_notes: updates.admin_notes,
        },
        timestamp: new Date().toISOString(),
      });
    } catch (_) {}

    return NextResponse.json({
      success: true,
      brand_request: localUpdated,
    });
  } catch (error) {
    console.error("PUT Brand Request Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE: Admin deletion of brand request
export async function DELETE(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!isAdminOrOps(user)) {
      return NextResponse.json(
        { error: "Access Denied. Administrator authorization required." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ error: "Brand Request ID is required" }, { status: 400 });
    }

    if (isServerSupabaseConfigured()) {
      if (!isValidUuid(id)) {
        return NextResponse.json({ error: "Invalid brand request ID format." }, { status: 400 });
      }

      const supabase = getSupabaseServer();
      const { data: deleted, error: sbErr } = await supabase
        .from("brand_requests")
        .delete()
        .eq("id", id)
        .select("id");

      if (sbErr) {
        console.error("Supabase brand_requests delete error:", sbErr.message || sbErr);
        return NextResponse.json({ error: "Failed to delete brand request." }, { status: 500 });
      }

      if (!deleted || deleted.length === 0) {
        return NextResponse.json({ error: "Brand request not found" }, { status: 404 });
      }

      return NextResponse.json({ success: true, message: "Brand request removed." });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const removed = db.delete("brand_requests", "id", id);
    if (!removed) {
      return NextResponse.json({ error: "Brand request not found" }, { status: 404 });
    }

    try {
      db.insert("audit_logs", {
        actor_id: user.id,
        action: "delete_brand_request",
        entity: "brand_requests",
        before: { id },
        timestamp: new Date().toISOString(),
      });
    } catch (_) {}

    return NextResponse.json({ success: true, message: "Brand request removed." });
  } catch (error) {
    console.error("DELETE Brand Request Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
