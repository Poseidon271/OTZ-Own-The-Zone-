import { NextResponse } from "next/server";
import { enforceCsrf, getSessionUser } from "@/lib/serverAuth";
import { enforceRateLimit } from "@/lib/rateLimit";
import {
  getMediaOwnerUpdateSession,
  MediaOwnerForbiddenError,
  MediaOwnerReviewError,
  MediaOwnerTokenGoneError,
  submitMediaOwnerUpdate,
} from "@/lib/mediaOwnerReview";
import { ListingsUnavailableError } from "@/lib/listingsRepository";

export const dynamic = "force-dynamic";

function handleError(error) {
  if (
    error instanceof MediaOwnerForbiddenError ||
    error instanceof MediaOwnerTokenGoneError ||
    error instanceof MediaOwnerReviewError
  ) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof ListingsUnavailableError || error?.status === 503) {
    return NextResponse.json({ error: error.message }, { status: 503 });
  }
  console.error("Media owner update API error:", error);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

export async function GET(request, context) {
  try {
    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "media_owner_update:get",
      limit: 60,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const params = await context.params;
    const token = params?.token || "";
    const actorUser = await getSessionUser(request).catch(() => null);
    const session = await getMediaOwnerUpdateSession(token, actorUser);

    return NextResponse.json({
      success: true,
      ...session,
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request, context) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "media_owner_update:post",
      limit: 20,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const params = await context.params;
    const token = params?.token || "";
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const actorUser = await getSessionUser(request).catch(() => null);
    const updated = await submitMediaOwnerUpdate(token, body, actorUser);

    return NextResponse.json({
      success: true,
      listingId: updated.id,
      state: updated.state,
      resubmittedAt: updated.resubmitted_at,
      message: "Thank you! Your updated listing details have been resubmitted for final OTZ admin review.",
    });
  } catch (error) {
    return handleError(error);
  }
}
