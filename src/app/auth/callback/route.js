import { NextResponse } from "next/server";
import {
  getSupabasePublicServer,
  getSupabaseServer,
  isServerSupabaseConfigured,
} from "@/lib/supabaseServer";
import { getAdminConfig } from "@/lib/envServer";
import {
  createRevocableAdminSession,
  isAccountRestricted,
  sanitizePublicRole,
} from "@/lib/serverAuth";

function getSafeRedirectPath(rawPath) {
  if (
    typeof rawPath === "string" &&
    rawPath.startsWith("/") &&
    !rawPath.startsWith("//") &&
    !rawPath.includes("\\")
  ) {
    return rawPath;
  }
  return "/dashboard";
}

function buildLoginErrorRedirect(origin, errorCode, nextPath) {
  const errorUrl = new URL("/login", origin);
  errorUrl.searchParams.set("error", errorCode);
  if (nextPath && nextPath !== "/dashboard") {
    errorUrl.searchParams.set("redirect", nextPath);
  }
  return NextResponse.redirect(errorUrl);
}

export async function GET(request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = getSafeRedirectPath(searchParams.get("next") || searchParams.get("redirectTo"));
  const type = searchParams.get("type");

  if (code && isServerSupabaseConfigured()) {
    try {
      const publicClient = getSupabasePublicServer();
      const { data, error } = await publicClient.auth.exchangeCodeForSession(code);

      if (error || !data?.session || !data?.user) {
        console.error(
          "Auth callback code exchange failed:",
          error?.message || error || "Missing session or user"
        );
        return buildLoginErrorRedirect(origin, "oauth_callback_failed", next);
      }

      // Reject OAuth logins for ADMIN_EMAIL unless explicitly provisioned with app_metadata.role === "admin"
      const { adminEmail } = getAdminConfig();
      const oauthEmail = data.user.email?.trim().toLowerCase() || "";
      if (adminEmail && oauthEmail === adminEmail && data.user.app_metadata?.role !== "admin") {
        return buildLoginErrorRedirect(origin, "admin_claim_required", next);
      }

      // Sync profile via privileged server client (never trust user_metadata.role for privileged roles)
      try {
        const adminClient = getSupabaseServer();
        const { data: existingProf, error: profFetchErr } = await adminClient
          .from("profiles")
          .select("id, state, metadata")
          .eq("id", data.user.id)
          .maybeSingle();

        if (profFetchErr) {
          console.error(
            "Auth callback profile lookup error:",
            profFetchErr.message || profFetchErr
          );
          return buildLoginErrorRedirect(origin, "profile_sync_failed", next);
        }

        if (isAccountRestricted(data.user, existingProf)) {
          return buildLoginErrorRedirect(origin, "account_unavailable", next);
        }

        if (!existingProf) {
          const safeRole = sanitizePublicRole(data.user.user_metadata?.role);
          const { error: profUpsertErr } = await adminClient.from("profiles").upsert(
            [
              {
                id: data.user.id,
                email: data.user.email,
                full_name:
                  data.user.user_metadata?.full_name ||
                  data.user.user_metadata?.name ||
                  data.user.email?.split("@")[0],
                phone: data.user.user_metadata?.phone || "",
                company: data.user.user_metadata?.company || "Personal Account",
                role: safeRole,
                avatar_url:
                  data.user.user_metadata?.avatar_url || data.user.user_metadata?.picture || "",
              },
            ],
            { onConflict: "id", ignoreDuplicates: true }
          );

          if (profUpsertErr) {
            console.error(
              "Auth callback profile upsert error:",
              profUpsertErr.message || profUpsertErr
            );
            return buildLoginErrorRedirect(origin, "profile_sync_failed", next);
          }
        }
      } catch (profErr) {
        console.error("Auth callback profile sync error:", profErr.message || profErr);
        return buildLoginErrorRedirect(origin, "profile_sync_failed", next);
      }

      const target = type === "recovery" ? "/reset-password" : next;
      const response = NextResponse.redirect(new URL(target, origin));

      let sessionToken = data.session.access_token;
      let cookieExpires = data.session.expires_at
        ? new Date(data.session.expires_at * 1000)
        : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

      if (adminEmail && oauthEmail === adminEmail && data.user.app_metadata?.role === "admin") {
        const adminSession = await createRevocableAdminSession(oauthEmail, {
          actorId: data.user.id,
          metadata: { auth_provider: "oauth" },
        });
        sessionToken = adminSession.token;
        cookieExpires = new Date(adminSession.expiresAt);
      }

      response.cookies.set("otz_session", sessionToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        expires: cookieExpires,
        path: "/",
      });

      // Ensure legacy JS-readable otz_token cookie is cleared
      response.cookies.set("otz_token", "", {
        httpOnly: false,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        expires: new Date(0),
        path: "/",
      });

      return response;
    } catch (e) {
      console.error("Auth callback exchange error:", e);
      return buildLoginErrorRedirect(origin, "oauth_callback_failed", next);
    }
  }

  return NextResponse.redirect(new URL(next, origin));
}
