import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSupabaseServer, isServerSupabaseConfigured } from "@/lib/supabaseServer";
import { enforceCsrf, getSessionUser, isAdminOrOps } from "@/lib/serverAuth";
import { enforceRateLimit } from "@/lib/rateLimit";
import { buildOwnerOrFilter, isProduction, isValidUuid } from "@/lib/env";
import {
  getHostListingIds,
  getListingSummaryForEnquiry,
  ListingsUnavailableError,
} from "@/lib/listingsRepository";

const STATIC_CATALOG_ID_REGEX = /^(mkt|news|mag)-/i;

function isStaticCatalogListingId(id) {
  return typeof id === "string" && STATIC_CATALOG_ID_REGEX.test(id.trim());
}

function formatSupabaseEnquiry(enq) {
  return {
    ...enq,
    userName: enq.user_name,
    userEmail: enq.user_email,
    userPhone: enq.user_phone,
    userCompany: enq.user_company,
    listingTitle: enq.listing_title || "Direct Sourcing Request",
  };
}

function formatSupabaseHostEnquiry(enq) {
  return {
    ...formatSupabaseEnquiry(enq),
    brandName: enq.user_name,
    brandCompany: enq.user_company,
    brandEmail: enq.user_email,
    brandPhone: enq.user_phone,
  };
}

export async function GET(request) {
  try {
    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const listingId = searchParams.get("listingId");

    if (isServerSupabaseConfigured()) {
      const supabase = getSupabaseServer();

      // 1. Ops / Admin Console View (all enquiries)
      if (isAdminOrOps(user)) {
        let query = supabase
          .from("enquiries")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(500);

        if (listingId) {
          query = query.eq("referenced_listing_id", listingId);
        }

        const { data: sbEnq, error: sbErr } = await query;
        if (sbErr) {
          console.error("Supabase GET admin enquiries error:", sbErr.message || sbErr);
          return NextResponse.json({ error: "Failed to load enquiries." }, { status: 500 });
        }

        return NextResponse.json({
          enquiries: (sbEnq || []).map(formatSupabaseEnquiry),
        });
      }

      // 2. Host Inbox View (enquiries referencing listings owned by authenticated host)
      if (user.role === "host") {
        const hostListingIds = await getHostListingIds(user);
        if (hostListingIds.length === 0) {
          return NextResponse.json({ enquiries: [] });
        }

        let hostQuery = supabase
          .from("enquiries")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(500);

        if (listingId) {
          if (!hostListingIds.includes(listingId)) {
            return NextResponse.json({ enquiries: [] });
          }
          hostQuery = hostQuery.eq("referenced_listing_id", listingId);
        } else {
          hostQuery = hostQuery.in("referenced_listing_id", hostListingIds);
        }

        const { data: hostEnq, error: hostErr } = await hostQuery;
        if (hostErr) {
          console.error("Supabase GET host enquiries error:", hostErr.message || hostErr);
          return NextResponse.json({ error: "Failed to load enquiries." }, { status: 500 });
        }

        return NextResponse.json({
          enquiries: (hostEnq || []).map(formatSupabaseHostEnquiry),
        });
      }

      // 3. Authenticated User / Brand own enquiries
      const orFilter = buildOwnerOrFilter(user, "user_email");
      if (!orFilter) {
        return NextResponse.json({ enquiries: [] });
      }

      let query = supabase
        .from("enquiries")
        .select("*")
        .or(orFilter)
        .order("created_at", { ascending: false })
        .limit(500);

      if (listingId) {
        query = query.eq("referenced_listing_id", listingId);
      }

      const { data: sbData, error: sbErr } = await query;
      if (sbErr) {
        console.error("Supabase GET user enquiries error:", sbErr.message || sbErr);
        return NextResponse.json({ error: "Failed to load enquiries." }, { status: 500 });
      }

      return NextResponse.json({
        enquiries: (sbData || []).map(formatSupabaseEnquiry),
      });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    // Development-only FileDb fallback
    if (isAdminOrOps(user)) {
      const localEnquiries = db.get("enquiries") || [];
      const mapped = localEnquiries.map((enq) => {
        const enqUser = db.get("users", (u) => u.account_id === enq.account_id)[0] || {};
        const enqAccount = db.find("accounts", "id", enq.account_id) || {};
        const listing = enq.referenced_listing_id
          ? db.find("listings", "id", enq.referenced_listing_id)
          : null;

        return {
          ...enq,
          userName: enq.user_name || enqUser.name,
          userEmail: enq.user_email || enqUser.email,
          userPhone: enq.user_phone || enqUser.phone,
          userCompany: enq.user_company || enqAccount.company,
          listingTitle: enq.listing_title || (listing ? listing.title : "Direct Sourcing Request"),
        };
      });
      return NextResponse.json({ enquiries: mapped });
    }

    if (user.role === "host") {
      const hostListingIds = await getHostListingIds(user);
      const enquiries = db.get("enquiries", (e) =>
        hostListingIds.includes(String(e.referenced_listing_id || ""))
      );

      const mappedEnquiries = await Promise.all(
        enquiries.map(async (enq) => {
          const enqUser = db.get("users", (u) => u.account_id === enq.account_id)[0] || {};
          const enqAccount = db.find("accounts", "id", enq.account_id) || {};
          const listing = enq.referenced_listing_id
            ? await getListingSummaryForEnquiry(enq.referenced_listing_id)
            : null;

          return {
            id: enq.id,
            created_at: enq.created_at,
            type: enq.type,
            message: enq.message,
            stage: enq.stage,
            referenced_listing_id: enq.referenced_listing_id || null,
            listing_title: enq.listing_title || (listing ? listing.title : null),
            listingTitle: enq.listing_title || (listing ? listing.title : "Listing"),
            brandName: enq.user_name || enqUser.name,
            brandCompany: enq.user_company || enqAccount.company,
            brandEmail: enq.user_email || enqUser.email,
            brandPhone: enq.user_phone || enqUser.phone,
          };
        })
      );

      return NextResponse.json({ enquiries: mappedEnquiries });
    }

    const localEnquiries =
      db.get(
        "enquiries",
        (e) =>
          e.account_id === user.account_id ||
          e.user_id === user.id ||
          e.user_email === user.email
      ) || [];

    const userEnquiries = await Promise.all(
      localEnquiries.map(async (enq) => {
        const listing = enq.referenced_listing_id
          ? await getListingSummaryForEnquiry(enq.referenced_listing_id)
          : null;
        return {
          ...enq,
          listingTitle: enq.listing_title || (listing ? listing.title : "Direct Service Request"),
        };
      })
    );

    return NextResponse.json({ enquiries: userEnquiries });
  } catch (error) {
    if (error instanceof ListingsUnavailableError || error?.status === 503) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error("GET Enquiries Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "enquiry:post",
      limit: 30,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const user = await getSessionUser(request);
    const body = await request.json();
    const {
      type = "listing",
      source,
      referenced_listing_id,
      listing_title,
      message,
      budget_band,
      timeline,
      sponsorship_tier,
      name,
      email,
      phone,
      company,
    } = body;

    if (!message || !String(message).trim()) {
      return NextResponse.json(
        { error: "Enquiry details/message is required" },
        { status: 400 }
      );
    }

    const cleanListingId =
      referenced_listing_id !== undefined &&
      referenced_listing_id !== null &&
      String(referenced_listing_id).trim() !== ""
        ? String(referenced_listing_id).trim()
        : null;

    let resolvedListingTitle =
      typeof listing_title === "string" && listing_title.trim() ? listing_title.trim() : null;

    if (cleanListingId && !isStaticCatalogListingId(cleanListingId)) {
      const listingSummary = await getListingSummaryForEnquiry(cleanListingId);
      if (!listingSummary) {
        return NextResponse.json(
          { error: "Referenced listing was not found." },
          { status: 404 }
        );
      }
      if (listingSummary.state !== "published") {
        return NextResponse.json(
          { error: "Referenced listing is not available for enquiries." },
          { status: 400 }
        );
      }
      // Authoritative title from database; never trust client title for operational listings
      resolvedListingTitle = listingSummary.title || resolvedListingTitle;
    }

    const userName = (name || user?.name || "Client").trim();
    const userEmail = (email || user?.email || "").trim().toLowerCase();
    const userPhone = (phone || user?.phone || "").trim();
    const userCompany = (company || user?.company || "Personal Account").trim();

    const payload = {
      user_id: user && isValidUuid(user.id) ? user.id : null,
      account_id: user?.account_id || user?.id || "guest",
      type: type || "listing",
      source: source || "marketplace",
      referenced_listing_id: cleanListingId,
      listing_title: resolvedListingTitle,
      user_name: userName,
      user_email: userEmail,
      user_phone: userPhone,
      user_company: userCompany,
      message: String(message).trim(),
      budget_band: budget_band || null,
      timeline: timeline || null,
      sponsorship_tier: sponsorship_tier || null,
      stage: "Enquiry received",
      assignee: "ops-unassigned",
      notes: [
        {
          author: "System (Capture)",
          text: `Enquiry submitted via ${source || "marketplace"} path.`,
          timestamp: new Date().toISOString(),
        },
      ],
    };

    if (isServerSupabaseConfigured()) {
      const supabase = getSupabaseServer();
      const { data: sbData, error: sbErr } = await supabase
        .from("enquiries")
        .insert([payload])
        .select();

      if (sbErr || !sbData || sbData.length === 0) {
        console.error("Supabase enquiry insert error:", sbErr?.message || sbErr);
        return NextResponse.json(
          { error: "Failed to submit enquiry. Please try again." },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        enquiryId: sbData[0].id,
        message: "Enquiry submitted successfully. Our team will contact you shortly.",
      });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    // Development-only FileDb persistence
    const enquiry = db.insert("enquiries", payload);
    return NextResponse.json({
      success: true,
      enquiryId: enquiry.id,
      message: "Enquiry submitted successfully. Our team will contact you shortly.",
    });
  } catch (error) {
    if (error instanceof ListingsUnavailableError || error?.status === 503) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error("POST Enquiry Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PUT(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isAdminOrOps(user)) {
      return NextResponse.json(
        { error: "Unauthorized access to workflow pipeline" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { id, stage, assignee, noteText } = body;

    if (!id) {
      return NextResponse.json({ error: "Enquiry ID required" }, { status: 400 });
    }

    if (isServerSupabaseConfigured()) {
      if (!isValidUuid(id)) {
        return NextResponse.json({ error: "Invalid enquiry ID format" }, { status: 400 });
      }

      const supabase = getSupabaseServer();
      const { data: existing, error: fetchErr } = await supabase
        .from("enquiries")
        .select("*")
        .eq("id", id)
        .maybeSingle();

      if (fetchErr) {
        console.error("Supabase PUT enquiry lookup error:", fetchErr.message);
        return NextResponse.json({ error: "Failed to retrieve enquiry" }, { status: 500 });
      }

      if (!existing) {
        return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
      }

      const updates = {};
      if (stage) updates.stage = stage;
      if (assignee) updates.assignee = assignee;

      if (noteText) {
        const updatedNotes = Array.isArray(existing.notes) ? [...existing.notes] : [];
        updatedNotes.push({
          author: user.name,
          text: noteText,
          timestamp: new Date().toISOString(),
        });
        updates.notes = updatedNotes;
      }

      if (Object.keys(updates).length === 0) {
        return NextResponse.json({ error: "No valid update fields provided" }, { status: 400 });
      }

      const { data: updated, error: updateErr } = await supabase
        .from("enquiries")
        .update(updates)
        .eq("id", id)
        .select()
        .single();

      if (updateErr) {
        console.error("Supabase PUT enquiry update error:", updateErr.message);
        return NextResponse.json({ error: "Failed to update enquiry" }, { status: 500 });
      }

      return NextResponse.json({
        success: true,
        enquiry: formatSupabaseEnquiry(updated),
      });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    // Development-only FileDb fallback
    const enquiry = db.find("enquiries", "id", id);
    if (!enquiry) {
      return NextResponse.json({ error: "Enquiry not found" }, { status: 404 });
    }

    const updates = {};
    if (stage) updates.stage = stage;
    if (assignee) updates.assignee = assignee;

    if (noteText) {
      const updatedNotes = Array.isArray(enquiry.notes) ? [...enquiry.notes] : [];
      updatedNotes.push({
        author: user.name,
        text: noteText,
        timestamp: new Date().toISOString(),
      });
      updates.notes = updatedNotes;
    }

    const updatedEnquiry = db.update("enquiries", "id", id, updates);

    try {
      db.insert("audit_logs", {
        actor_id: user.id,
        action: "update_enquiry_pipeline",
        entity: "enquiries",
        before: { stage: enquiry.stage, assignee: enquiry.assignee },
        after: { stage: updatedEnquiry.stage, assignee: updatedEnquiry.assignee },
        timestamp: new Date().toISOString(),
      });
    } catch (_) {}

    return NextResponse.json({ success: true, enquiry: updatedEnquiry });
  } catch (error) {
    console.error("PUT Enquiry Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
