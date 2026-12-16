import { NextResponse } from "next/server";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { enforceCsrf } from "@/lib/serverAuth";
import { enforceRateLimit } from "@/lib/rateLimit";
import { isProduction } from "@/lib/envServer";
import { getSupabaseServer, isServerSupabaseConfigured } from "@/lib/supabaseServer";
import {
  getVendorOnboardingSession,
  OnboardingGoneError,
  OnboardingNotFoundError,
  OnboardingUnavailableError,
  OnboardingValidationError,
} from "@/lib/vendorOnboarding";

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const PHOTO_BUCKET = "vendor-media";
const DOC_BUCKET = "vendor-docs";

const ALLOWED_IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_DOC_MIME = new Set(["application/pdf"]);

function hasValidMagicBytes(buf, mimeType) {
  if (!buf || buf.length < 4) return false;
  if (mimeType === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === "image/webp") {
    return (
      buf.length >= 12 &&
      buf.toString("ascii", 0, 4) === "RIFF" &&
      buf.toString("ascii", 8, 12) === "WEBP"
    );
  }
  if (mimeType === "application/pdf") {
    return buf.toString("ascii", 0, 5) === "%PDF-";
  }
  return false;
}

function safeFileExt(mimeType) {
  switch (mimeType) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "application/pdf":
      return "pdf";
    default:
      return "bin";
  }
}

async function ensureStorageBucket(supabase, bucketName, isPublic) {
  const { data: buckets } = await supabase.storage.listBuckets();
  const exists = Array.isArray(buckets) && buckets.some((b) => b.name === bucketName);
  if (exists) return;

  const { error } = await supabase.storage.createBucket(bucketName, {
    public: isPublic,
    fileSizeLimit: MAX_FILE_BYTES,
    allowedMimeTypes: isPublic
      ? ["image/jpeg", "image/png", "image/webp"]
      : ["application/pdf", "image/jpeg", "image/png", "image/webp"],
  });

  if (error && !/already exists/i.test(error.message || "")) {
    throw new Error(`Storage bucket initialization failed: ${error.message}`);
  }
}

export async function POST(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "vendor_onboarding:upload",
      limit: 30,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ error: "Invalid multipart form upload." }, { status: 400 });
    }

    const token = String(
      formData.get("token") || request.headers.get("x-onboarding-token") || ""
    ).trim();
    const kind = formData.get("kind") === "document" ? "document" : "photo";
    const file = formData.get("file");

    if (!token) {
      return NextResponse.json({ error: "Onboarding token is required." }, { status: 400 });
    }
    if (!file || typeof file !== "object" || typeof file.arrayBuffer !== "function") {
      return NextResponse.json({ error: "Upload file is required." }, { status: 400 });
    }

    const session = await getVendorOnboardingSession(token);
    const mimeType = String(file.type || "").trim().toLowerCase();

    if (kind === "photo" && !ALLOWED_IMAGE_MIME.has(mimeType)) {
      return NextResponse.json(
        { error: "Photos must be JPG, PNG, or WEBP images." },
        { status: 400 }
      );
    }
    if (kind === "document" && !ALLOWED_DOC_MIME.has(mimeType) && !ALLOWED_IMAGE_MIME.has(mimeType)) {
      return NextResponse.json(
        { error: "Supporting documents must be PDF or image files (JPG, PNG, WEBP)." },
        { status: 400 }
      );
    }

    if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: "File size must be between 1 byte and 5 MB." },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.length > MAX_FILE_BYTES) {
      return NextResponse.json({ error: "File exceeds 5 MB limit." }, { status: 400 });
    }
    if (!hasValidMagicBytes(buffer, mimeType)) {
      return NextResponse.json(
        { error: "File content does not match its declared MIME type." },
        { status: 400 }
      );
    }

    const originalName = String(file.name || "upload")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 80);
    const ext = safeFileExt(mimeType);
    const objectPath = `${session.submission.id}/${crypto.randomUUID()}.${ext}`;

    if (isServerSupabaseConfigured()) {
      const supabase = getSupabaseServer();
      const bucket = kind === "document" ? DOC_BUCKET : PHOTO_BUCKET;
      const isPublic = kind === "photo";

      await ensureStorageBucket(supabase, bucket, isPublic);

      const { error: uploadErr } = await supabase.storage
        .from(bucket)
        .upload(objectPath, buffer, {
          contentType: mimeType,
          upsert: false,
        });

      if (uploadErr) {
        console.error("Supabase storage upload error:", uploadErr.message || uploadErr);
        return NextResponse.json(
          { error: "Failed to upload file to secure storage." },
          { status: 500 }
        );
      }

      let publicOrProxyUrl = "";
      if (isPublic) {
        const { data: pubData } = supabase.storage.from(bucket).getPublicUrl(objectPath);
        publicOrProxyUrl = pubData?.publicUrl || "";
      } else {
        publicOrProxyUrl = `/api/admin/vendor-media?bucket=${encodeURIComponent(
          bucket
        )}&path=${encodeURIComponent(objectPath)}`;
      }

      return NextResponse.json({
        success: true,
        asset: {
          url: publicOrProxyUrl,
          bucket,
          path: objectPath,
          name: originalName,
          mimeType,
          size: buffer.length,
          kind,
        },
      });
    }

    if (isProduction()) {
      return NextResponse.json(
        { error: "File storage service is unavailable." },
        { status: 503 }
      );
    }

    // Development-only temp fallback when Supabase is disabled
    const devDir = path.join(os.tmpdir(), "otz-vendor-uploads", session.submission.id);
    fs.mkdirSync(devDir, { recursive: true });
    const fileName = `${crypto.randomUUID()}.${ext}`;
    fs.writeFileSync(path.join(devDir, fileName), buffer);

    return NextResponse.json({
      success: true,
      asset: {
        url: `/api/admin/vendor-media?bucket=local-tmp&path=${encodeURIComponent(
          `${session.submission.id}/${fileName}`
        )}`,
        bucket: "local-tmp",
        path: `${session.submission.id}/${fileName}`,
        name: originalName,
        mimeType,
        size: buffer.length,
        kind,
      },
    });
  } catch (error) {
    if (
      error instanceof OnboardingValidationError ||
      error instanceof OnboardingNotFoundError ||
      error instanceof OnboardingGoneError ||
      error instanceof OnboardingUnavailableError
    ) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Vendor upload API error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
