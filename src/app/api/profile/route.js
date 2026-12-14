import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { getSupabaseServer, isServerSupabaseConfigured } from "@/lib/supabaseServer";
import {
  enforceCsrf,
  getSessionUser,
  isAdminOrOps,
  revokeAdminSessionsByEmail,
  sanitizePublicRole,
} from "@/lib/serverAuth";
import { buildOwnerOrFilter, isProduction, isValidUuid } from "@/lib/env";

export async function GET(request) {
  try {
    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let profile = user.profile || null;

    if (isValidUuid(user.id)) {
      if (!isServerSupabaseConfigured()) {
        if (isProduction()) {
          return NextResponse.json(
            { error: "Database service is not configured." },
            { status: 503 }
          );
        }
      } else {
        const supabase = getSupabaseServer();
        const { data: profData, error: profErr } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", user.id)
          .maybeSingle();

        if (profErr) {
          console.error("Supabase GET profile error:", profErr.message);
          return NextResponse.json({ error: "Failed to load profile." }, { status: 500 });
        }
        if (profData) {
          profile = profData;
        }
      }
    }

    return NextResponse.json({
      success: true,
      user,
      profile,
    });
  } catch (error) {
    console.error("Profile GET Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;
    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { action } = body;

    // 1. UPDATE USER / BRAND PROFILE (never allows updating role)
    if (action === "update-profile") {
      const {
        name,
        full_name,
        phone,
        company,
        niche,
        goals,
        primary_goal,
        budget_band,
        geography,
        timeline,
      } = body;

      const updatedName = (full_name || name || user.name || "").trim();
      const updatedPhone = (phone !== undefined ? phone : user.phone || "").trim();
      const updatedCompany = (company !== undefined ? company : user.company || "").trim();

      const profileData = {
        full_name: updatedName,
        phone: updatedPhone,
        company: updatedCompany,
        niche: niche || "",
        goals: Array.isArray(goals) ? goals : [],
        primary_goal: primary_goal || "",
        budget_band: budget_band || "",
        geography: geography || "",
        timeline: timeline || "",
        updated_at: new Date().toISOString(),
      };

      if (isServerSupabaseConfigured()) {
        if (!isValidUuid(user.id)) {
          return NextResponse.json(
            { error: "Profile updates require a Supabase-authenticated user account." },
            { status: 400 }
          );
        }

        const supabase = getSupabaseServer();

        // Update existing profile row without modifying `role`
        const { data: updatedProf, error: updateErr } = await supabase
          .from("profiles")
          .update(profileData)
          .eq("id", user.id)
          .select()
          .maybeSingle();

        if (updateErr) {
          console.error("Supabase profile update error:", updateErr.message);
          return NextResponse.json({ error: "Failed to save profile changes." }, { status: 500 });
        }

        let finalProfile = updatedProf;
        if (!finalProfile) {
          const { data: insertedProf, error: insertErr } = await supabase
            .from("profiles")
            .insert([
              {
                id: user.id,
                email: user.email,
                role: isAdminOrOps(user) ? user.role : sanitizePublicRole(user.role),
                ...profileData,
              },
            ])
            .select()
            .single();

          if (insertErr) {
            console.error("Supabase profile insert error:", insertErr.message);
            return NextResponse.json(
              { error: "Failed to initialize profile changes." },
              { status: 500 }
            );
          }
          finalProfile = insertedProf;
        }

        return NextResponse.json({
          success: true,
          profile: finalProfile,
          user: {
            ...user,
            name: updatedName,
            phone: updatedPhone,
            company: updatedCompany,
            profile: finalProfile,
          },
        });
      }

      if (isProduction()) {
        return NextResponse.json(
          { error: "Database service is not configured." },
          { status: 503 }
        );
      }

      // Development-only FileDb fallback
      const localProfile = db.find("brand_profiles", "account_id", user.account_id || user.id);
      if (localProfile) {
        db.update("brand_profiles", "account_id", user.account_id || user.id, profileData);
      } else {
        db.insert("brand_profiles", {
          account_id: user.account_id || user.id,
          ...profileData,
        });
      }

      const localUser = db.find("users", "id", user.id);
      if (localUser) {
        db.update("users", "id", user.id, {
          name: updatedName,
          phone: updatedPhone,
        });
      }

      try {
        db.insert("audit_logs", {
          actor_id: user.id,
          action: "update_profile",
          entity: "profiles",
          after: profileData,
          timestamp: new Date().toISOString(),
        });
      } catch (_) {}

      return NextResponse.json({
        success: true,
        profile: profileData,
        user: {
          ...user,
          name: updatedName,
          phone: updatedPhone,
          company: updatedCompany,
          profile: profileData,
        },
      });
    }

    // 2. DELETE ACCOUNT (DPDP compliance)
    if (action === "delete-account") {
      const requestedAt = new Date().toISOString();

      if (isServerSupabaseConfigured() && isValidUuid(user.id)) {
        const supabase = getSupabaseServer();
        const { data: rpcRes, error: rpcErr } = await supabase.rpc(
          "otz_request_account_deletion_with_audit",
          { p_user_id: user.id }
        );

        if (rpcErr) {
          console.error(
            "Supabase delete-account RPC error:",
            rpcErr.code || "",
            rpcErr.message || rpcErr
          );
          const code = String(rpcErr.code || "");
          if (code === "P0002") {
            return NextResponse.json({ error: "Account not found." }, { status: 404 });
          }
          if (code === "22023") {
            return NextResponse.json(
              { error: rpcErr.message || "Invalid account deletion request." },
              { status: 400 }
            );
          }
          return NextResponse.json(
            { error: "Failed to record account deletion request." },
            { status: 503 }
          );
        }

        if (!rpcRes || typeof rpcRes !== "object" || rpcRes.state !== "deletion_requested") {
          return NextResponse.json(
            { error: "Failed to record account deletion request." },
            { status: 503 }
          );
        }
      } else if (isProduction() && isValidUuid(user.id)) {
        return NextResponse.json(
          { error: "Database service is not configured." },
          { status: 503 }
        );
      } else if (!isProduction()) {
        const accountId = user.account_id || user.id;
        const sessions = db.get("sessions", (s) => s.user_id === user.id);
        sessions.forEach((s) => {
          db.update("sessions", "id", s.id, { revoked_at: requestedAt });
        });
        db.update("accounts", "id", accountId, {
          state: "suspended",
          deleted_at: requestedAt,
        });
        try {
          db.insert("audit_logs", {
            actor_id: user.id,
            action: "request_account_deletion",
            entity: "accounts",
            after: { id: accountId, state: "suspended", delete_requested_at: requestedAt },
            timestamp: requestedAt,
          });
        } catch (_) {}
      }

      await revokeAdminSessionsByEmail(user.email, "account_deletion_requested");

      const cookieStore = await cookies();
      cookieStore.set("otz_session", "", { expires: new Date(0), path: "/" });
      cookieStore.set("otz_token", "", { expires: new Date(0), path: "/" });

      return NextResponse.json({
        success: true,
        message: "Account deletion requested. 30-day retention window holds.",
      });
    }

    // 3. EXPORT DATA (DPDP compliance)
    if (action === "export-data") {
      let brandRequests = [];
      let enquiries = [];
      let savedListings = [];

      if (isServerSupabaseConfigured()) {
        const supabase = getSupabaseServer();
        const brFilter = buildOwnerOrFilter(user, "email");
        const enqFilter = buildOwnerOrFilter(user, "user_email");

        if (brFilter) {
          const { data: brData, error: brErr } = await supabase
            .from("brand_requests")
            .select("*")
            .or(brFilter);
          if (brErr) {
            console.error("Export brand_requests error:", brErr.message);
            return NextResponse.json({ error: "Failed to export account data." }, { status: 500 });
          }
          brandRequests = brData || [];
        }

        if (enqFilter) {
          const { data: enqData, error: enqErr } = await supabase
            .from("enquiries")
            .select("*")
            .or(enqFilter);
          if (enqErr) {
            console.error("Export enquiries error:", enqErr.message);
            return NextResponse.json({ error: "Failed to export account data." }, { status: 500 });
          }
          enquiries = enqData || [];
        }

        if (isValidUuid(user.id)) {
          const { data: savedData, error: savedErr } = await supabase
            .from("saved_listings")
            .select("*")
            .eq("user_id", user.id);
          if (savedErr) {
            console.error("Export saved_listings error:", savedErr.message);
            return NextResponse.json({ error: "Failed to export account data." }, { status: 500 });
          }
          savedListings = savedData || [];
        }
      } else if (isProduction()) {
        return NextResponse.json(
          { error: "Database service is not configured." },
          { status: 503 }
        );
      } else {
        enquiries =
          db.get(
            "enquiries",
            (e) => e.account_id === user.account_id || e.user_id === user.id
          ) || [];
      }

      const exportPayload = {
        exported_at: new Date().toISOString(),
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          company: user.company,
        },
        profile: user.profile || null,
        enquiries,
        brand_requests: brandRequests,
        saved_listings: savedListings,
      };

      return NextResponse.json({ success: true, data: exportPayload });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error) {
    console.error("Profile API Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
