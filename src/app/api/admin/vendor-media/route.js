import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { getSessionUser, isAdminOrOps } from "@/lib/serverAuth";
import { isProduction } from "@/lib/envServer";
import { getSupabaseServer, isServerSupabaseConfigured } from "@/lib/supabaseServer";

const ALLOWED_BUCKETS = new Set(["vendor-media", "vendor-docs", "local-tmp"]);

export async function GET(request) {
  try {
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

    const { searchParams } = new URL(request.url);
    const bucket = String(searchParams.get("bucket") || "").trim();
    const objectPath = String(searchParams.get("path") || "").trim();

    if (!ALLOWED_BUCKETS.has(bucket) || !objectPath || objectPath.includes("..")) {
      return NextResponse.json({ error: "Invalid media path or bucket." }, { status: 400 });
    }

    if (bucket === "local-tmp") {
      if (isProduction()) {
        return NextResponse.json({ error: "Unavailable in production." }, { status: 404 });
      }
      const base = path.resolve(os.tmpdir(), "otz-vendor-uploads");
      const resolved = path.resolve(base, objectPath);
      if (!resolved.startsWith(base) || !fs.existsSync(resolved)) {
        return NextResponse.json({ error: "File not found." }, { status: 404 });
      }
      const data = fs.readFileSync(resolved);
      const ext = path.extname(resolved).toLowerCase();
      const mime =
        ext === ".pdf"
          ? "application/pdf"
          : ext === ".png"
          ? "image/png"
          : ext === ".webp"
          ? "image/webp"
          : "image/jpeg";
      return new NextResponse(data, {
        status: 200,
        headers: {
          "Content-Type": mime,
          "Cache-Control": "private, max-age=60",
        },
      });
    }

    if (!isServerSupabaseConfigured()) {
      return NextResponse.json({ error: "Storage service unavailable." }, { status: 503 });
    }

    const supabase = getSupabaseServer();
    const { data, error } = await supabase.storage.from(bucket).download(objectPath);
    if (error || !data) {
      return NextResponse.json({ error: "Document not found." }, { status: 404 });
    }

    const arrayBuffer = await data.arrayBuffer();
    const contentType = data.type || (objectPath.endsWith(".pdf") ? "application/pdf" : "application/octet-stream");
    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=60",
      },
    });
  } catch (error) {
    console.error("Admin vendor media proxy error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
