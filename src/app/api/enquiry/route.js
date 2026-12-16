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
import { getStaticCatalogListing } from "@/lib/staticCatalogLookup";
import { enrichInquiriesWithProfileContacts } from "@/lib/inquiryContactEnrichment";

const ENQUIRY_PAGE_SIZE = 500;
const ENQUIRY_MAX_SCAN_PAGES = 20; // Bounded scan of up to 10,000 cart enquiry rows per filtered query
const ENQUIRY_MAX_RESULTS = 500;

function parseReferencedListingIds(value) {
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function enquiryMatchesListingId(enq, targetListingId) {
  if (!targetListingId) return true;
  return parseReferencedListingIds(enq?.referenced_listing_id).includes(targetListingId);
}

function enquiryMatchesHostListings(enq, hostIdSet, filterListingId) {
  const tokens = parseReferencedListingIds(enq?.referenced_listing_id);
  if (tokens.length === 0) return false;
  if (filterListingId) {
    return hostIdSet.has(filterListingId) && tokens.includes(filterListingId);
  }
  return tokens.some((id) => hostIdSet.has(id));
}

function mergeSortedEnquiries(primaryRows, secondaryRows) {
  const byId = new Map();
  for (const row of [...(primaryRows || []), ...(secondaryRows || [])]) {
    if (!row) continue;
    const key = row.id || `${row.created_at || ""}:${row.referenced_listing_id || ""}`;
    if (!byId.has(key)) {
      byId.set(key, row);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
    .slice(0, ENQUIRY_MAX_RESULTS);
}

async function resolveEnquiryDisplayTitle(enq, { defaultTitle, resolveSingleTitle }) {
  if (typeof enq?.listing_title === "string" && enq.listing_title.trim()) {
    return enq.listing_title.trim();
  }
  const ids = parseReferencedListingIds(enq?.referenced_listing_id);
  if (ids.length === 0) {
    return defaultTitle;
  }
  const firstId = ids[0];
  const staticEntry = getStaticCatalogListing(firstId);
  const firstTitle =
    staticEntry?.title || (await resolveSingleTitle(firstId)) || firstId;
  if (ids.length === 1) {
    return firstTitle || defaultTitle;
  }
  return firstTitle && firstTitle !== firstId
    ? `${firstTitle} + ${ids.length - 1} more`
    : `${ids.length} Media Opportunities`;
}

function validateOptionalStringField(value, fieldName, maxLen = 200) {
  if (value === undefined || value === null) {
    return { value: "" };
  }
  if (typeof value !== "string") {
    return { error: `${fieldName} must be a string.` };
  }
  return { value: value.trim().slice(0, maxLen) };
}

async function fetchMatchingEnquiries(buildBaseQuery, predicate) {
  const matched = [];
  for (let page = 0; page < ENQUIRY_MAX_SCAN_PAGES; page++) {
    const from = page * ENQUIRY_PAGE_SIZE;
    const to = from + ENQUIRY_PAGE_SIZE - 1;
    let query = buildBaseQuery();
    const hasRange = typeof query.range === "function";
    query = hasRange ? query.range(from, to) : query.limit(ENQUIRY_PAGE_SIZE);

    const { data, error } = await query;
    if (error) {
      return { data: null, error };
    }

    const rows = data || [];
    for (const row of rows) {
      if (predicate(row)) {
        matched.push(row);
        if (matched.length >= ENQUIRY_MAX_RESULTS) {
          return { data: matched, error: null };
        }
      }
    }

    if (!hasRange || rows.length < ENQUIRY_PAGE_SIZE) {
      break;
    }
  }
  return { data: matched, error: null };
}

function formatSupabaseEnquiry(enq) {
  return {
    ...enq,
    userName: enq.user_name,
    userEmail: enq.user_email,
    userPhone: enq.user_phone,
    userCompany: enq.user_company,
    brandName: enq.user_name,
    brandCompany: enq.user_company,
    brandEmail: enq.user_email,
    brandPhone: enq.user_phone,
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
    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "enquiry:get",
      limit: 60,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const rawListingId = searchParams.get("listingId");
    const listingId = typeof rawListingId === "string" ? rawListingId.trim() : "";

    if (isServerSupabaseConfigured()) {
      const supabase = getSupabaseServer();

      // 1. Ops / Admin Console View (all enquiries)
      if (isAdminOrOps(user)) {
        let sbEnq = null;
        let sbErr = null;

        if (listingId) {
          const [directRes, cartRes] = await Promise.all([
            supabase
              .from("enquiries")
              .select("*")
              .eq("referenced_listing_id", listingId)
              .order("created_at", { ascending: false })
              .limit(ENQUIRY_MAX_RESULTS),
            fetchMatchingEnquiries(
              () =>
                supabase
                  .from("enquiries")
                  .select("*")
                  .eq("type", "marketplace_cart")
                  .order("created_at", { ascending: false }),
              (enq) => enquiryMatchesListingId(enq, listingId)
            ),
          ]);
          sbErr = directRes.error || cartRes.error;
          sbEnq = sbErr ? null : mergeSortedEnquiries(directRes.data, cartRes.data);
        } else {
          const res = await supabase
            .from("enquiries")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(ENQUIRY_MAX_RESULTS);
          sbEnq = res.data;
          sbErr = res.error;
        }

        if (sbErr) {
          console.error("Supabase GET admin enquiries error:", sbErr.message || sbErr);
          return NextResponse.json({ error: "Failed to load enquiries." }, { status: 500 });
        }

        const enrichedEnquiries = await enrichInquiriesWithProfileContacts(
          supabase,
          sbEnq || [],
          {
            name: "user_name",
            email: "user_email",
            phone: "user_phone",
            company: "user_company",
          }
        );

        return NextResponse.json({
          enquiries: enrichedEnquiries.map(formatSupabaseEnquiry),
        });
      }

      // 2. Host Inbox View (enquiries referencing listings owned by authenticated host)
      if (user.role === "host") {
        const hostListingIds = await getHostListingIds(user);
        if (hostListingIds.length === 0) {
          return NextResponse.json({ enquiries: [] });
        }
        const hostIdSet = new Set(hostListingIds);

        if (listingId && !hostIdSet.has(listingId)) {
          return NextResponse.json({ enquiries: [] });
        }

        // Selective DB queries: exact match for single-listing enquiries + bounded scan of cart enquiries only
        let directQuery = supabase
          .from("enquiries")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(ENQUIRY_MAX_RESULTS);

        directQuery = listingId
          ? directQuery.eq("referenced_listing_id", listingId)
          : directQuery.in("referenced_listing_id", hostListingIds);

        const [directRes, cartRes] = await Promise.all([
          directQuery,
          fetchMatchingEnquiries(
            () =>
              supabase
                .from("enquiries")
                .select("*")
                .eq("type", "marketplace_cart")
                .order("created_at", { ascending: false }),
            (enq) => enquiryMatchesHostListings(enq, hostIdSet, listingId)
          ),
        ]);

        const hostErr = directRes.error || cartRes.error;
        if (hostErr) {
          console.error("Supabase GET host enquiries error:", hostErr.message || hostErr);
          return NextResponse.json({ error: "Failed to load enquiries." }, { status: 500 });
        }

        const mergedHostEnq = mergeSortedEnquiries(directRes.data, cartRes.data);
        return NextResponse.json({
          enquiries: mergedHostEnq.map(formatSupabaseHostEnquiry),
        });
      }

      // 3. Authenticated User / Brand own enquiries
      const orFilter = buildOwnerOrFilter(user, "user_email");
      if (!orFilter) {
        return NextResponse.json({ enquiries: [] });
      }

      let sbData = null;
      let sbErr = null;
      if (listingId) {
        const res = await fetchMatchingEnquiries(
          () =>
            supabase
              .from("enquiries")
              .select("*")
              .or(orFilter)
              .order("created_at", { ascending: false }),
          (enq) => enquiryMatchesListingId(enq, listingId)
        );
        sbData = res.data;
        sbErr = res.error;
      } else {
        const res = await supabase
          .from("enquiries")
          .select("*")
          .or(orFilter)
          .order("created_at", { ascending: false })
          .limit(ENQUIRY_MAX_RESULTS);
        sbData = res.data;
        sbErr = res.error;
      }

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
      const localEnquiries = (db.get("enquiries") || []).filter((enq) =>
        enquiryMatchesListingId(enq, listingId)
      );
      const mapped = await Promise.all(
        localEnquiries.map(async (enq) => {
          const enqUser = db.get("users", (u) => u.account_id === enq.account_id)[0] || {};
          const enqAccount = db.find("accounts", "id", enq.account_id) || {};
          const listingTitle = await resolveEnquiryDisplayTitle(enq, {
            defaultTitle: "Direct Sourcing Request",
            resolveSingleTitle: async (singleId) => db.find("listings", "id", singleId)?.title || null,
          });

          return {
            ...enq,
            userName: enq.user_name || enqUser.name,
            userEmail: enq.user_email || enqUser.email,
            userPhone: enq.user_phone || enqUser.phone,
            userCompany: enq.user_company || enqAccount.company,
            listingTitle,
          };
        })
      );
      return NextResponse.json({ enquiries: mapped });
    }

    if (user.role === "host") {
      const hostListingIds = await getHostListingIds(user);
      const hostIdSet = new Set(hostListingIds);
      const enquiries = db.get("enquiries", (e) =>
        enquiryMatchesHostListings(e, hostIdSet, listingId)
      );

      const mappedEnquiries = await Promise.all(
        enquiries.map(async (enq) => {
          const enqUser = db.get("users", (u) => u.account_id === enq.account_id)[0] || {};
          const enqAccount = db.find("accounts", "id", enq.account_id) || {};
          const resolvedTitle = await resolveEnquiryDisplayTitle(enq, {
            defaultTitle: "Listing",
            resolveSingleTitle: async (singleId) =>
              (await getListingSummaryForEnquiry(singleId))?.title || null,
          });

          return {
            id: enq.id,
            created_at: enq.created_at,
            type: enq.type,
            message: enq.message,
            stage: enq.stage,
            referenced_listing_id: enq.referenced_listing_id || null,
            listing_title: enq.listing_title || resolvedTitle,
            listingTitle: resolvedTitle,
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
          (e.account_id === user.account_id ||
            e.user_id === user.id ||
            e.user_email === user.email) &&
          enquiryMatchesListingId(e, listingId)
      ) || [];

    const userEnquiries = await Promise.all(
      localEnquiries.map(async (enq) => {
        const listingTitle = await resolveEnquiryDisplayTitle(enq, {
          defaultTitle: "Direct Service Request",
          resolveSingleTitle: async (singleId) =>
            (await getListingSummaryForEnquiry(singleId))?.title || null,
        });
        return {
          ...enq,
          listingTitle,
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
    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 });
    }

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

    if (typeof message !== "string" || !message.trim()) {
      return NextResponse.json(
        { error: "Enquiry details/message is required" },
        { status: 400 }
      );
    }

    const fieldChecks = [
      ["name", name, 120],
      ["email", email, 200],
      ["phone", phone, 60],
      ["company", company, 160],
      ["listing_title", listing_title, 240],
      ["budget_band", budget_band, 120],
      ["timeline", timeline, 120],
      ["sponsorship_tier", sponsorship_tier, 120],
      ["type", type, 80],
      ["source", source, 80],
    ];
    const validatedFields = {};
    for (const [fieldName, rawVal, maxLen] of fieldChecks) {
      const check = validateOptionalStringField(rawVal, fieldName, maxLen);
      if (check.error) {
        return NextResponse.json({ error: check.error }, { status: 400 });
      }
      validatedFields[fieldName] = check.value;
    }

    if (
      referenced_listing_id !== undefined &&
      referenced_listing_id !== null &&
      typeof referenced_listing_id !== "string"
    ) {
      return NextResponse.json(
        { error: "referenced_listing_id must be a string." },
        { status: 400 }
      );
    }
    const rawRef = typeof referenced_listing_id === "string" ? referenced_listing_id : "";
    const resolvedType = validatedFields.type || "listing";
    const resolvedSource = validatedFields.source || "marketplace";
    const isCartEnquiry =
      resolvedType === "marketplace_cart" || resolvedSource === "marketplace_cart";

    let cleanListingId = null;
    let resolvedListingTitle = validatedFields.listing_title || null;

    if (rawRef.trim() !== "") {
      if (isCartEnquiry) {
        const parts = rawRef.split(",");
        const listingIds = [];
        const seenIds = new Set();

        for (const part of parts) {
          const trimmed = part.trim();
          if (!trimmed) {
            return NextResponse.json(
              { error: "referenced_listing_id contains empty or malformed entries." },
              { status: 400 }
            );
          }
          if (seenIds.has(trimmed)) {
            return NextResponse.json(
              { error: "referenced_listing_id contains duplicate listing IDs." },
              { status: 400 }
            );
          }
          seenIds.add(trimmed);
          listingIds.push(trimmed);
        }

        if (listingIds.length > 200) {
          return NextResponse.json(
            { error: "Cart enquiry cannot reference more than 200 listings." },
            { status: 400 }
          );
        }

        for (const singleId of listingIds) {
          const staticEntry = getStaticCatalogListing(singleId);
          if (staticEntry) {
            continue;
          }
          const listingSummary = await getListingSummaryForEnquiry(singleId);
          if (!listingSummary) {
            return NextResponse.json(
              { error: `Referenced listing was not found: ${singleId}` },
              { status: 404 }
            );
          }
          if (listingSummary.state !== "published") {
            return NextResponse.json(
              { error: `Referenced listing is not available for enquiries: ${singleId}` },
              { status: 400 }
            );
          }
        }

        cleanListingId = listingIds.join(", ");
      } else {
        cleanListingId = rawRef.trim();
        const staticEntry = getStaticCatalogListing(cleanListingId);
        if (staticEntry) {
          resolvedListingTitle = staticEntry.title || resolvedListingTitle;
        } else {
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
          // Authoritative title from database; never trust client title for single operational listings
          resolvedListingTitle = listingSummary.title || resolvedListingTitle;
        }
      }
    }

    const userName =
      validatedFields.name ||
      (typeof user?.name === "string" ? user.name.trim() : "") ||
      "Client";
    const userEmail = (
      validatedFields.email ||
      (typeof user?.email === "string" ? user.email.trim() : "")
    ).toLowerCase();
    const userPhone =
      validatedFields.phone ||
      (typeof user?.phone === "string" ? user.phone.trim() : "");
    const userCompany =
      validatedFields.company ||
      (typeof user?.company === "string" ? user.company.trim() : "") ||
      "Personal Account";

    const payload = {
      user_id: user && isValidUuid(user.id) ? user.id : null,
      account_id: user?.account_id || user?.id || "guest",
      type: resolvedType,
      source: resolvedSource,
      referenced_listing_id: cleanListingId,
      listing_title: resolvedListingTitle,
      user_name: userName,
      user_email: userEmail,
      user_phone: userPhone,
      user_company: userCompany,
      message: message.trim(),
      budget_band: validatedFields.budget_band || null,
      timeline: validatedFields.timeline || null,
      sponsorship_tier: validatedFields.sponsorship_tier || null,
      stage: "Enquiry received",
      assignee: "ops-unassigned",
      notes: [
        {
          author: "System (Capture)",
          text: `Enquiry submitted via ${resolvedSource} path.`,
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
