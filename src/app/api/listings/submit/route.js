import { NextResponse } from "next/server";
import { enforceCsrf, getSessionUser } from "@/lib/serverAuth";
import { enforceRateLimit } from "@/lib/rateLimit";
import {
  createListing,
  ListingConflictError,
  ListingValidationError,
  ListingsUnavailableError,
} from "@/lib/listingsRepository";

export async function POST(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "listings_submit:post",
      limit: 20,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (user.role !== "host") {
      return NextResponse.json(
        { error: "Only registered hosts can submit listings." },
        { status: 403 }
      );
    }

    let body;
    try {
      body = await request.json();
    } catch (_) {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const listing = await createListing(body, user);

    return NextResponse.json({
      success: true,
      listingId: listing.id,
      message: "Listing submitted for ops review.",
    });
  } catch (error) {
    if (error instanceof ListingValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof ListingConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof ListingsUnavailableError || error?.status === 503) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error("Listing submission API error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
