import { NextResponse } from "next/server";
import {
  getAllListingsForAdmin,
  getHostListingsForUser,
  getListingById,
  getPublishedListings,
  ListingsUnavailableError,
} from "@/lib/listingsRepository";
import { getSessionUser, isAdminOrOps } from "@/lib/serverAuth";

export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const scope = searchParams.get("scope");

    if (scope === "admin") {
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

      const listings = await getAllListingsForAdmin();
      if (id) {
        const cleanId = id.trim();
        const listing = listings.find((item) => item.id === cleanId);
        if (!listing) {
          return NextResponse.json({ error: "Listing not found" }, { status: 404 });
        }
        return NextResponse.json({ listing });
      }

      return NextResponse.json({ listings });
    }

    if (scope === "host") {
      const user = await getSessionUser(request);
      if (!user) {
        return NextResponse.json({ error: "Authentication required." }, { status: 401 });
      }
      if (user.role !== "host" && !isAdminOrOps(user)) {
        return NextResponse.json(
          { error: "Access Denied. Host authorization required." },
          { status: 403 }
        );
      }

      const listings = await getHostListingsForUser(user);
      return NextResponse.json({ listings });
    }

    if (id) {
      const listing = await getListingById(id);
      if (!listing) {
        return NextResponse.json({ error: "Listing not found or pending review" }, { status: 404 });
      }
      return NextResponse.json({ listing });
    }

    // Return all published listings
    const listings = await getPublishedListings();
    return NextResponse.json({ listings });
  } catch (error) {
    if (error instanceof ListingsUnavailableError || error?.status === 503) {
      return NextResponse.json(
        { error: "Listings service is temporarily unavailable." },
        { status: 503 }
      );
    }
    console.error("Listings API Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
