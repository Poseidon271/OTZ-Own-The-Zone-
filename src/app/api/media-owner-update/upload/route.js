import { NextResponse } from "next/server";
import { enforceCsrf, getSessionUser } from "@/lib/serverAuth";
import { enforceRateLimit } from "@/lib/rateLimit";
import {
  MediaOwnerForbiddenError,
  MediaOwnerReviewError,
  MediaOwnerTokenGoneError,
  uploadMediaOwnerAsset,
} from "@/lib/mediaOwnerReview";
import { ListingsUnavailableError } from "@/lib/listingsRepository";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "media_owner_upload:post",
      limit: 30,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ error: "Multipart form-data payload is required." }, { status: 400 });
    }

    const token = String(formData.get("token") || "");
    const kind = String(formData.get("kind") || "photo").toLowerCase();
    const file = formData.get("file");
    const actorUser = await getSessionUser(request).catch(() => null);

    const asset = await uploadMediaOwnerAsset({
      rawToken: token,
      file,
      kind,
      actorUser,
    });

    return NextResponse.json({ success: true, asset });
  } catch (error) {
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
    console.error("Media owner asset upload error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
