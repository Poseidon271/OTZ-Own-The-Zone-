import "server-only";
import { NextResponse } from "next/server";

const DEFAULT_WINDOW_MS = 60 * 1000;
const DEFAULT_LIMIT = 30;
const MAX_BUCKETS = 5000;

const globalStore = globalThis.__OTZ_RATE_LIMIT_STORE__ || new Map();
if (!globalThis.__OTZ_RATE_LIMIT_STORE__) {
  globalThis.__OTZ_RATE_LIMIT_STORE__ = globalStore;
}

export function getClientIp(request) {
  if (!request || typeof request.headers?.get !== "function") {
    return "unknown";
  }
  const edgeIp =
    request.headers.get("x-vercel-forwarded-for") ||
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-real-ip");
  if (edgeIp && edgeIp.trim()) {
    return edgeIp.split(",")[0].trim();
  }
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded && forwarded.trim()) {
    const parts = forwarded
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      return parts[parts.length - 1];
    }
  }
  return "unknown";
}

function pruneExpiredBuckets(now) {
  if (globalStore.size <= MAX_BUCKETS) return;
  for (const [key, bucket] of globalStore.entries()) {
    if (!bucket || now >= bucket.resetAt) {
      globalStore.delete(key);
    }
  }
  if (globalStore.size > MAX_BUCKETS) {
    globalStore.clear();
  }
}

/**
 * In-memory per-instance rate limiter for API abuse protection.
 * NOTE: On serverless platforms (e.g. Vercel multi-instance), pair with Vercel WAF /
 * Upstash Redis for globally shared enforcement across warm lambdas.
 */
export function checkRateLimit(
  request,
  { keyPrefix = "api", limit = DEFAULT_LIMIT, windowMs = DEFAULT_WINDOW_MS, identifier = null } = {}
) {
  const clientKey = identifier || getClientIp(request);
  // Skip throttling when neither forwarding headers nor explicit identifier exist (e.g. local unit harnesses)
  if (clientKey === "unknown") {
    return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
  }

  const now = Date.now();
  pruneExpiredBuckets(now);

  const bucketKey = `${keyPrefix}:${clientKey}`;
  let bucket = globalStore.get(bucketKey);

  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    globalStore.set(bucketKey, bucket);
  }

  bucket.count += 1;

  if (bucket.count > limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
      resetAt: bucket.resetAt,
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, limit - bucket.count),
    retryAfterSeconds: 0,
    resetAt: bucket.resetAt,
  };
}

export function enforceRateLimit(request, options = {}) {
  const result = checkRateLimit(request, options);
  if (!result.allowed) {
    return NextResponse.json(
      {
        error: "Too many requests. Please wait briefly and try again.",
        retryAfterSeconds: result.retryAfterSeconds,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(result.retryAfterSeconds),
          "X-RateLimit-Remaining": "0",
        },
      }
    );
  }
  return null;
}

export function resetRateLimitStore() {
  globalStore.clear();
}
