import { NextResponse } from "next/server";
import { getSupabaseServer, isServerSupabaseConfigured } from "@/lib/supabaseServer";
import { enforceCsrf, getSessionUser } from "@/lib/serverAuth";
import { isValidUuid } from "@/lib/env";

export async function GET(request) {
  try {
    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!isServerSupabaseConfigured()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    if (!isValidUuid(user.id)) {
      return NextResponse.json({ success: true, saved_listings: [] });
    }

    const supabase = getSupabaseServer();
    const { data, error } = await supabase
      .from("saved_listings")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) {
      console.error("Supabase GET saved_listings error:", error.message || error);
      return NextResponse.json(
        { error: "Failed to retrieve saved listings." },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, saved_listings: data || [] });
  } catch (error) {
    console.error("GET saved listings error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!isServerSupabaseConfigured()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    if (!isValidUuid(user.id)) {
      return NextResponse.json(
        { error: "Saved listings require a Supabase-authenticated user account." },
        { status: 400 }
      );
    }

    const body = await request.json();
    const { listing_id, listing_data } = body;

    if (!listing_id) {
      return NextResponse.json({ error: "listing_id is required" }, { status: 400 });
    }

    const supabase = getSupabaseServer();
    const { data, error } = await supabase
      .from("saved_listings")
      .upsert(
        [
          {
            user_id: user.id,
            listing_id: String(listing_id),
            listing_data: listing_data && typeof listing_data === "object" ? listing_data : {},
            created_at: new Date().toISOString(),
          },
        ],
        { onConflict: "user_id,listing_id" }
      )
      .select();

    if (error) {
      console.error("Supabase POST saved_listings error:", error.message || error);
      return NextResponse.json(
        { error: "Failed to save listing." },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, item: data?.[0] || null });
  } catch (error) {
    console.error("POST saved listings error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!isServerSupabaseConfigured()) {
      return NextResponse.json(
        { error: "Database service is not configured." },
        { status: 503 }
      );
    }

    if (!isValidUuid(user.id)) {
      return NextResponse.json(
        { error: "Saved listings require a Supabase-authenticated user account." },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(request.url);
    const listingId = searchParams.get("listing_id") || searchParams.get("id");

    if (!listingId) {
      return NextResponse.json({ error: "listing_id is required" }, { status: 400 });
    }

    const supabase = getSupabaseServer();
    const { error } = await supabase
      .from("saved_listings")
      .delete()
      .eq("user_id", user.id)
      .eq("listing_id", String(listingId));

    if (error) {
      console.error("Supabase DELETE saved_listings error:", error.message || error);
      return NextResponse.json(
        { error: "Failed to remove saved listing." },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, message: "Removed from saved listings" });
  } catch (error) {
    console.error("DELETE saved listings error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
