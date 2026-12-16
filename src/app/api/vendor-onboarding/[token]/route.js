import { NextResponse } from "next/server";
import { enforceCsrf } from "@/lib/serverAuth";
import { enforceRateLimit } from "@/lib/rateLimit";
import {
  getVendorOnboardingSession,
  OnboardingConflictError,
  OnboardingGoneError,
  OnboardingNotFoundError,
  OnboardingUnavailableError,
  OnboardingValidationError,
  saveVendorOnboardingDraft,
  submitVendorOnboardingListing,
} from "@/lib/vendorOnboarding";

export const dynamic = "force-dynamic";

function handleOnboardingError(error) {
  if (
    error instanceof OnboardingValidationError ||
    error instanceof OnboardingNotFoundError ||
    error instanceof OnboardingConflictError ||
    error instanceof OnboardingGoneError ||
    error instanceof OnboardingUnavailableError
  ) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error("Vendor onboarding API error:", error);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

export async function GET(request, context) {
  try {
    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "vendor_onboarding:get",
      limit: 60,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const params = await context.params;
    const token = params?.token || "";
    const session = await getVendorOnboardingSession(token);

    return NextResponse.json({
      success: true,
      expiresAt: session.expiresAt,
      draftPayload: session.draftPayload,
      submission: session.submission,
    });
  } catch (error) {
    return handleOnboardingError(error);
  }
}

export async function PATCH(request, context) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "vendor_onboarding:patch",
      limit: 60,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const params = await context.params;
    const token = params?.token || "";
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const result = await saveVendorOnboardingDraft(token, body.draftPayload ?? body);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return handleOnboardingError(error);
  }
}

export async function POST(request, context) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "vendor_onboarding:post",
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

    const listing = await submitVendorOnboardingListing(token, body);
    return NextResponse.json({
      success: true,
      listingId: listing.id,
      state: listing.state,
      message:
        "Thank you! Your complete media listing has been submitted and is pending OTZ admin review before live publication.",
    });
  } catch (error) {
    return handleOnboardingError(error);
  }
}
