import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSupabaseServer, isServerSupabaseConfigured } from "@/lib/supabaseServer";
import { enforceCsrf, getSessionUser, isAdminOrOps } from "@/lib/serverAuth";
import { enforceRateLimit } from "@/lib/rateLimit";
import { isProduction, isValidUuid } from "@/lib/env";

const ALLOWED_VENDOR_STATUSES = new Set([
  "New",
  "Contacted",
  "In Review",
  "Approved",
  "Archived",
]);

// GET: Authenticated Administrator access only
export async function GET(request) {
  try {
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

    if (isServerSupabaseConfigured()) {
      const supabase = getSupabaseServer();
      const { data: sbSubmissions, error: sbError } = await supabase
        .from("vendor_submissions")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500);

      if (sbError) {
        console.error("Supabase GET vendor_submissions error:", sbError.message || sbError);
        return NextResponse.json(
          { error: "Failed to load vendor submissions." },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        submissions: sbSubmissions || [],
      });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    // Development-only FileDb fallback
    const submissions = db.get("vendor_submissions") || [];
    const sorted = [...submissions].sort(
      (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
    );

    return NextResponse.json({
      success: true,
      submissions: sorted,
    });
  } catch (error) {
    console.error("GET Vendor Submissions Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// POST: Public submission of "Join the OTZ Media Network" vendor form
export async function POST(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "vendor_submissions:post",
      limit: 30,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const sessionUser = await getSessionUser(request);
    const body = await request.json();
    const { name, company, business_name, phone, email, media_type, mediaType } = body;

    const finalName = (name || "").trim();
    const finalCompany = (company || business_name || "").trim();
    const finalPhone = (phone || "").trim();
    const finalEmail = (email || "").trim().toLowerCase();
    const finalMediaType = (media_type || mediaType || "OOH").trim();

    if (!finalName) {
      return NextResponse.json({ error: "Full Name is required" }, { status: 400 });
    }
    if (!finalCompany) {
      return NextResponse.json({ error: "Business / Brand Name is required" }, { status: 400 });
    }
    if (!finalPhone || !/^\d{7,15}$/.test(finalPhone.replace(/\D/g, ""))) {
      return NextResponse.json({ error: "A valid phone number is required" }, { status: 400 });
    }
    if (!finalEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(finalEmail)) {
      return NextResponse.json({ error: "A valid work email is required" }, { status: 400 });
    }

    const userId = sessionUser && isValidUuid(sessionUser.id) ? sessionUser.id : null;

    if (isServerSupabaseConfigured()) {
      const supabase = getSupabaseServer();
      const { data: sbData, error: sbError } = await supabase
        .from("vendor_submissions")
        .insert([
          {
            user_id: userId,
            name: finalName,
            business_name: finalCompany,
            phone: finalPhone,
            email: finalEmail,
            media_type: finalMediaType,
            status: "New",
          },
        ])
        .select();

      if (sbError || !sbData || sbData.length === 0) {
        console.error("Supabase vendor_submissions insert error:", sbError?.message || sbError);
        return NextResponse.json(
          { error: "Unable to submit your request right now. Please try again." },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        id: sbData[0].id,
        message: "Thanks! Your request has been received. Our team will get in touch with you soon.",
      });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    // Development-only FileDb fallback
    const submission = db.insert("vendor_submissions", {
      user_id: userId,
      name: finalName,
      business_name: finalCompany,
      phone: finalPhone,
      email: finalEmail,
      media_type: finalMediaType,
      status: "New",
    });

    try {
      db.insert("audit_logs", {
        actor_id: userId || "public_vendor",
        action: "vendor_network_submission",
        entity: "vendor_submissions",
        after: {
          id: submission?.id || "sub",
          business_name: finalCompany,
          media_type: finalMediaType,
        },
        timestamp: new Date().toISOString(),
      });
    } catch (_) {}

    return NextResponse.json({
      success: true,
      id: submission?.id,
      message: "Thanks! Your request has been received. Our team will get in touch with you soon.",
    });
  } catch (error) {
    console.error("POST Vendor Submission Error:", error.message || error);
    return NextResponse.json(
      { error: "Unable to submit your request right now. Please try again." },
      { status: 500 }
    );
  }
}

// PUT: Admin update of submission status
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
    const { id, status, notes } = body;

    if (!id) {
      return NextResponse.json({ error: "Submission ID is required" }, { status: 400 });
    }

    const updates = {};
    if (status !== undefined) {
      if (!ALLOWED_VENDOR_STATUSES.has(status)) {
        return NextResponse.json({ error: "Invalid vendor submission status." }, { status: 400 });
      }
      updates.status = status;
    }
    if (notes !== undefined) updates.notes = notes;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No valid fields to update." }, { status: 400 });
    }

    if (isServerSupabaseConfigured()) {
      if (!isValidUuid(id)) {
        return NextResponse.json({ error: "Invalid submission ID format." }, { status: 400 });
      }

      const supabase = getSupabaseServer();
      const { data: sbUpdated, error: sbErr } = await supabase
        .from("vendor_submissions")
        .update(updates)
        .eq("id", id)
        .select();

      if (sbErr) {
        console.error("Supabase vendor_submissions update error:", sbErr.message || sbErr);
        return NextResponse.json({ error: "Failed to update submission." }, { status: 500 });
      }

      if (!sbUpdated || sbUpdated.length === 0) {
        return NextResponse.json({ error: "Submission not found" }, { status: 404 });
      }

      return NextResponse.json({
        success: true,
        submission: sbUpdated[0],
      });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const existing = db.find("vendor_submissions", "id", id);
    if (!existing) {
      return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    }

    const localUpdated = db.update("vendor_submissions", "id", id, updates);

    try {
      db.insert("audit_logs", {
        actor_id: user.id,
        action: "update_vendor_submission",
        entity: "vendor_submissions",
        before: { id, status: existing.status },
        after: { id, status: updates.status || existing.status },
        timestamp: new Date().toISOString(),
      });
    } catch (_) {}

    return NextResponse.json({
      success: true,
      submission: localUpdated,
    });
  } catch (error) {
    console.error("PUT Vendor Submission Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE: Admin deletion of submission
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
      return NextResponse.json({ error: "Submission ID is required" }, { status: 400 });
    }

    if (isServerSupabaseConfigured()) {
      if (!isValidUuid(id)) {
        return NextResponse.json({ error: "Invalid submission ID format." }, { status: 400 });
      }

      const supabase = getSupabaseServer();
      const { data: deleted, error: sbErr } = await supabase
        .from("vendor_submissions")
        .delete()
        .eq("id", id)
        .select("id");

      if (sbErr) {
        console.error("Supabase vendor_submissions delete error:", sbErr.message || sbErr);
        return NextResponse.json({ error: "Failed to delete submission." }, { status: 500 });
      }

      if (!deleted || deleted.length === 0) {
        return NextResponse.json({ error: "Submission not found" }, { status: 404 });
      }

      return NextResponse.json({ success: true, message: "Submission removed." });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    const removed = db.delete("vendor_submissions", "id", id);
    if (!removed) {
      return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    }

    try {
      db.insert("audit_logs", {
        actor_id: user.id,
        action: "delete_vendor_submission",
        entity: "vendor_submissions",
        before: { id },
        timestamp: new Date().toISOString(),
      });
    } catch (_) {}

    return NextResponse.json({ success: true, message: "Submission removed." });
  } catch (error) {
    console.error("DELETE Vendor Submission Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
