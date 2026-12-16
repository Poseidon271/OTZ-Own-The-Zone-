import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { enforceCsrf, getSessionUser } from "@/lib/serverAuth";
import { enforceRateLimit } from "@/lib/rateLimit";
import { getSupabaseServer, isServerSupabaseConfigured } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_PHOTO_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_DOC_MIME = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function verifyMagicBytes(buf, mimeType) {
  if (!buf || buf.length < 4) return false;
  if (mimeType === "image/jpeg") return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mimeType === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === "image/webp") {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mimeType === "application/pdf") {
    return buf.subarray(0, 4).toString("ascii") === "%PDF";
  }
  return false;
}

export async function POST(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const rateLimitError = enforceRateLimit(request, {
      keyPrefix: "listings_upload:post",
      limit: 30,
      windowMs: 60 * 1000,
    });
    if (rateLimitError) return rateLimitError;

    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (user.role !== "host") {
      return NextResponse.json(
        { error: "Only registered media owners (hosts) can upload inventory media." },
        { status: 403 }
      );
    }

    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ error: "Multipart form-data payload is required." }, { status: 400 });
    }

    const kind = String(formData.get("kind") || "photo").toLowerCase();
    const file = formData.get("file");
    if (!file || typeof file.arrayBuffer !== "function") {
      return NextResponse.json({ error: "File payload is required." }, { status: 400 });
    }
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "File must be between 1 byte and 5 MB." }, { status: 400 });
    }

    const mime = String(file.type || "").toLowerCase();
    const allowed = kind === "document" ? ALLOWED_DOC_MIME : ALLOWED_PHOTO_MIME;
    if (!allowed.has(mime)) {
      return NextResponse.json(
        {
          error:
            kind === "document"
              ? "Supporting documents must be PDF, JPG, PNG, or WEBP."
              : "Media photos must be JPG, JPEG, PNG, or WEBP.",
        },
        { status: 400 }
      );
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    if (!verifyMagicBytes(bytes, mime)) {
      return NextResponse.json(
        { error: "File contents do not match its declared MIME type." },
        { status: 400 }
      );
    }

    if (!isServerSupabaseConfigured()) {
      return NextResponse.json({ error: "Storage service is not configured." }, { status: 503 });
    }

    const ext = mime === "application/pdf" ? "pdf" : mime.split("/")[1].replace("jpeg", "jpg");
    const safeName = String(file.name || `upload.${ext}`).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
    const bucket = kind === "document" ? "vendor-docs" : "vendor-media";
    const ownerFolder = String(user.id || "host").replace(/[^a-zA-Z0-9_-]/g, "");
    const objectPath = `host-submissions/${ownerFolder}/${Date.now()}-${crypto
      .randomBytes(4)
      .toString("hex")}-${safeName}`;

    const supabase = getSupabaseServer();
    const { error: upErr } = await supabase.storage
      .from(bucket)
      .upload(objectPath, bytes, { contentType: mime, upsert: false });

    if (upErr) {
      return NextResponse.json(
        { error: `Storage upload failed (${bucket}): ${upErr.message || "unknown error"}` },
        { status: 503 }
      );
    }

    let url;
    if (bucket === "vendor-media") {
      const { data: pubData } = supabase.storage.from(bucket).getPublicUrl(objectPath);
      url = pubData?.publicUrl || "";
    } else {
      url = `/api/admin/vendor-media?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(
        objectPath
      )}`;
    }

    return NextResponse.json({
      success: true,
      asset: {
        name: safeName,
        path: objectPath,
        url,
        bucket,
        size: file.size,
        mimeType: mime,
      },
    });
  } catch (error) {
    console.error("Host listing upload API error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
