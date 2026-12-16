import crypto from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db, verifyPassword, hashPassword } from "@/lib/db";
import {
  getSupabasePublicServer,
  getSupabaseServer,
  isServerSupabaseConfigured,
} from "@/lib/supabaseServer";
import {
  createRevocableAdminSession,
  enforceCsrf,
  extractSessionToken,
  getSessionUser,
  isAccountRestricted,
  isAdminOrOps,
  resolveVerifiedSupabaseRole,
  revokeAdminSessionByToken,
  revokeAdminSessionsByEmail,
  safeCompare,
  sanitizePublicRole,
  sanitizeSessionUser,
} from "@/lib/serverAuth";
import { getAdminConfig, isProduction, isValidUuid } from "@/lib/envServer";
import { enforceRateLimit } from "@/lib/rateLimit";
import {
  checkEmailAccountExists,
  claimRegistrationCompletionToken,
  extractClientIp,
  issueEmailOtpChallenge,
  releaseRegistrationCompletionToken,
  verifyEmailOtpChallenge,
} from "@/lib/emailOtpService";

const writeAuditLog = (userId, action, entity, before = null, after = null) => {
  if (isProduction()) return;
  try {
    db.insert("audit_logs", {
      actor_id: userId || "guest",
      action,
      entity,
      before,
      after,
      timestamp: new Date().toISOString(),
    });
  } catch (_) {}
};

function setAuthCookies(cookieStore, token, expiresAt) {
  const expiryDate = new Date(expiresAt);
  cookieStore.set("otz_session", token, {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "lax",
    expires: expiryDate,
    path: "/",
  });
  // Purge any pre-existing JS-readable otz_token cookie
  cookieStore.set("otz_token", "", {
    httpOnly: false,
    secure: isProduction(),
    sameSite: "lax",
    expires: new Date(0),
    path: "/",
  });
}

function isSupabaseNetworkError(err) {
  if (!err) return false;
  const msg = String(err.message || "").toLowerCase();
  return (
    err.name === "AuthRetryableFetchError" ||
    err.status === 0 ||
    msg.includes("fetch failed") ||
    msg.includes("network") ||
    msg.includes("enotfound") ||
    msg.includes("econnrefused") ||
    msg.includes("etimedout")
  );
}

export async function GET(request) {
  try {
    const user = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ user: null });
    }
    return NextResponse.json({ user: sanitizeSessionUser(user) });
  } catch (error) {
    console.error("Auth GET error:", error);
    return NextResponse.json({ user: null });
  }
}

export async function POST(request) {
  try {
    const csrfError = enforceCsrf(request);
    if (csrfError) return csrfError;

    const body = await request.json().catch(() => ({}));
    const { action } = body || {};
    const cookieStore = await cookies();

    if (action && action !== "get-session" && action !== "logout") {
      const rateLimitError = enforceRateLimit(request, {
        keyPrefix: `auth:${String(action)}`,
        limit: 30,
        windowMs: 60 * 1000,
      });
      if (rateLimitError) return rateLimitError;
    }

    // =========================================================================
    // 0A. UNIVERSAL EMAIL ENTRY: CHECK EXISTING vs NEW EMAIL OTP
    // =========================================================================
    if (action === "start-email-auth" || action === "send-email-otp") {
      const cleanEmail = String(body?.email || "").trim().toLowerCase();
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return NextResponse.json(
          { error: "Please enter a valid email address." },
          { status: 400 }
        );
      }

      const emailRateLimit = enforceRateLimit(request, {
        keyPrefix: "auth:email-otp",
        identifier: cleanEmail,
        limit: 10,
        windowMs: 60 * 1000,
      });
      if (emailRateLimit) return emailRateLimit;

      let existsCheck;
      try {
        existsCheck = await checkEmailAccountExists(cleanEmail);
      } catch (err) {
        console.error("Email existence check failed:", err?.message || err);
        return NextResponse.json(
          { error: "Unable to verify email status. Please try again." },
          { status: 500 }
        );
      }

      if (existsCheck.exists) {
        return NextResponse.json({
          success: true,
          accountExists: true,
          nextStep: "password",
        });
      }

      const otpResult = await issueEmailOtpChallenge({
        email: cleanEmail,
        role: sanitizePublicRole(body?.role),
        ipAddress: extractClientIp(request),
      });

      if (!otpResult.ok) {
        return NextResponse.json(
          {
            error: otpResult.error,
            retryAfterSeconds: otpResult.retryAfterSeconds,
          },
          { status: otpResult.status || 400 }
        );
      }

      return NextResponse.json({
        success: true,
        accountExists: false,
        nextStep: "otp",
        expiresInSeconds: otpResult.expiresInSeconds,
        resendCooldownSeconds: otpResult.resendCooldownSeconds,
        intendedRole: otpResult.intendedRole,
        message: "Verification code sent to your email address.",
      });
    }

    // =========================================================================
    // 0B. VERIFY EMAIL OTP (PRE-REGISTRATION)
    // =========================================================================
    if (action === "verify-email-otp") {
      const cleanEmail = String(body?.email || "").trim().toLowerCase();
      const emailVerifyRateLimit = enforceRateLimit(request, {
        keyPrefix: "auth:email-verify",
        identifier: cleanEmail,
        limit: 15,
        windowMs: 60 * 1000,
      });
      if (emailVerifyRateLimit) return emailVerifyRateLimit;

      const verifyRes = await verifyEmailOtpChallenge({
        email: cleanEmail,
        code: body?.code,
      });

      if (!verifyRes.ok) {
        return NextResponse.json({ error: verifyRes.error }, { status: verifyRes.status || 400 });
      }

      return NextResponse.json({
        success: true,
        verified: true,
        completionToken: verifyRes.completionToken,
        intendedRole: verifyRes.intendedRole,
      });
    }

    // =========================================================================
    // 0C. COMPLETE REGISTRATION AFTER OTP VERIFICATION
    // =========================================================================
    if (action === "complete-email-registration") {
      const cleanEmail = String(body?.email || "").trim().toLowerCase();
      const completeRateLimit = enforceRateLimit(request, {
        keyPrefix: "auth:complete-registration",
        identifier: cleanEmail || "invalid",
        limit: 10,
        windowMs: 60 * 1000,
      });
      if (completeRateLimit) return completeRateLimit;

      const finalName = String(body?.name || body?.full_name || "").trim();
      const finalPhone = String(body?.phone || "").trim();
      const finalCompany =
        String(body?.company || body?.company_name || "").trim() || "Personal Account";
      const password = String(body?.password || "");
      const completionToken = String(body?.completionToken || "").trim();

      if (!cleanEmail || !completionToken) {
        return NextResponse.json(
          { error: "Email verification is required before creating an account." },
          { status: 400 }
        );
      }
      if (!finalName) {
        return NextResponse.json({ error: "Full name is required." }, { status: 400 });
      }
      if (password.length < 8) {
        return NextResponse.json(
          { error: "Password must be at least 8 characters long." },
          { status: 400 }
        );
      }

      const { adminEmail } = getAdminConfig();
      if (adminEmail && cleanEmail === adminEmail) {
        return NextResponse.json(
          { error: "This email address is reserved and cannot be used for public registration." },
          { status: 403 }
        );
      }

      if (!isServerSupabaseConfigured()) {
        return NextResponse.json(
          { error: "Authentication service is not configured." },
          { status: 503 }
        );
      }

      const tokenClaim = await claimRegistrationCompletionToken({
        email: cleanEmail,
        completionToken,
      });
      if (!tokenClaim.ok) {
        return NextResponse.json({ error: tokenClaim.error }, { status: tokenClaim.status || 400 });
      }

      const requestedRole = String(body?.role || "").trim().toLowerCase();
      const finalRole =
        requestedRole === "host" || requestedRole === "brand"
          ? requestedRole
          : sanitizePublicRole(tokenClaim.intendedRole);
      const adminSupabase = getSupabaseServer();
      const publicSupabase = getSupabasePublicServer();

      const { data: createdData, error: createErr } = await adminSupabase.auth.admin.createUser({
        email: cleanEmail,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: finalName,
          name: finalName,
          phone: finalPhone,
          company: finalCompany,
          role: finalRole,
        },
        app_metadata: {
          provider: "email",
          role: finalRole,
        },
      });

      if (createErr || !createdData?.user) {
        const msg = String(createErr?.message || "").toLowerCase();
        if (msg.includes("already") || msg.includes("exists") || msg.includes("registered")) {
          return NextResponse.json(
            { error: "An account with this email already exists. Please sign in instead." },
            { status: 409 }
          );
        }
        await releaseRegistrationCompletionToken({
          challengeId: tokenClaim.challengeId,
          completionToken,
        });
        return NextResponse.json(
          { error: createErr?.message || "Unable to create account." },
          { status: 400 }
        );
      }

      const createdUser = createdData.user;
      const { error: profErr } = await adminSupabase.from("profiles").upsert(
        [
          {
            id: createdUser.id,
            email: cleanEmail,
            full_name: finalName,
            phone: finalPhone,
            company: finalCompany,
            role: finalRole,
          },
        ],
        { onConflict: "id" }
      );

      if (profErr) {
        console.error("Supabase profile upsert error on verified signup:", profErr.message);
        if (typeof adminSupabase.auth?.admin?.deleteUser === "function") {
          await adminSupabase.auth.admin.deleteUser(createdUser.id).catch(() => {});
        }
        await releaseRegistrationCompletionToken({
          challengeId: tokenClaim.challengeId,
          completionToken,
        });
        return NextResponse.json(
          { error: "Unable to save profile details. Please try completing registration again." },
          { status: 500 }
        );
      }

      // Establish real Supabase session + HttpOnly otz_session cookie
      const { data: signInData, error: signInErr } = await publicSupabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      const token = signInData?.session?.access_token || null;
      if (!signInErr && token) {
        const expiresAt = signInData.session?.expires_at
          ? new Date(signInData.session.expires_at * 1000).toISOString()
          : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
        setAuthCookies(cookieStore, token, expiresAt);
      }

      return NextResponse.json({
        success: true,
        authenticated: Boolean(token),
        user: sanitizeSessionUser({
          id: createdUser.id,
          account_id: createdUser.id,
          name: finalName,
          email: cleanEmail,
          phone: finalPhone,
          company: finalCompany,
          role: finalRole,
          state: "verified",
        }),
        message: "Account created and verified successfully!",
      });
    }

    // =========================================================================
    // 0. EMAIL + PASSWORD LOGIN Flow (Single Supabase Auth signIn + Admin Guard)
    // =========================================================================
    if (action === "login-password" || action === "login") {
      const { email, password } = body;
      if (!email || !password) {
        return NextResponse.json({ error: "Email and password are required" }, { status: 400 });
      }

      const cleanEmail = email.trim().toLowerCase();
      const loginEmailLimit = enforceRateLimit(request, {
        keyPrefix: "auth:login-email",
        identifier: cleanEmail,
        limit: 15,
        windowMs: 60 * 1000,
      });
      if (loginEmailLimit) return loginEmailLimit;

      const { adminEmail, adminPassword, isConfigured: hasAdminEnv } = getAdminConfig();
      const isAdminEmail = Boolean(adminEmail && cleanEmail === adminEmail);

      let authenticatedViaSupabase = false;
      let supabaseSession = null;
      let sbUser = null;
      let supabaseRejectedCredentials = false;

      // 1. Attempt Supabase Auth sign in once using unprivileged public auth client
      if (isServerSupabaseConfigured()) {
        try {
          const publicSupabase = getSupabasePublicServer();
          const { data: sbSignIn, error: sbSignInErr } =
            await publicSupabase.auth.signInWithPassword({
              email: cleanEmail,
              password,
            });

          if (!sbSignInErr && sbSignIn?.user) {
            const isConfirmed = Boolean(
              sbSignIn.user.email_confirmed_at || sbSignIn.user.confirmed_at
            );
            if (isAdminEmail && !isConfirmed) {
              return NextResponse.json(
                { error: "Administrator email must be verified before signing in." },
                { status: 403 }
              );
            }

            if (isAdminEmail) {
              if (hasAdminEnv && !safeCompare(password, adminPassword)) {
                return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
              }

              if (sbSignIn.user.app_metadata?.role !== "admin") {
                if (!hasAdminEnv || !safeCompare(password, adminPassword)) {
                  return NextResponse.json(
                    { error: "Administrator account requires server-side app_metadata provisioning." },
                    { status: 403 }
                  );
                }

                // Upgrade verified ADMIN_EMAIL account to carry server-controlled app_metadata.role = "admin"
                const adminSupabase = getSupabaseServer();
                if (
                  adminSupabase.auth.admin &&
                  typeof adminSupabase.auth.admin.updateUserById === "function"
                ) {
                  const { data: updatedAdmin, error: promoteErr } =
                    await adminSupabase.auth.admin.updateUserById(sbSignIn.user.id, {
                      app_metadata: { ...(sbSignIn.user.app_metadata || {}), role: "admin" },
                    });
                  if (promoteErr) {
                    console.error("Failed to provision admin app_metadata claim:", promoteErr.message);
                    return NextResponse.json(
                      { error: "Failed to verify administrator privileges." },
                      { status: 500 }
                    );
                  }
                  const { data: refreshedSignIn } = await publicSupabase.auth.signInWithPassword({
                    email: cleanEmail,
                    password,
                  });
                  supabaseSession = refreshedSignIn?.session || sbSignIn.session;
                  sbUser =
                    refreshedSignIn?.user ||
                    updatedAdmin?.user || {
                      ...sbSignIn.user,
                      app_metadata: { ...(sbSignIn.user.app_metadata || {}), role: "admin" },
                    };
                } else {
                  return NextResponse.json(
                    { error: "Administrator account requires app_metadata.role provisioning." },
                    { status: 403 }
                  );
                }
              } else {
                supabaseSession = sbSignIn.session;
                sbUser = sbSignIn.user;
              }
            } else {
              supabaseSession = sbSignIn.session;
              sbUser = sbSignIn.user;
            }
            authenticatedViaSupabase = true;
          } else if (sbSignInErr && !isSupabaseNetworkError(sbSignInErr)) {
            if (isAdminEmail && hasAdminEnv && safeCompare(password, adminPassword)) {
              // Auto-provision admin in Supabase Auth ONLY if admin does not already exist
              try {
                const adminSupabase = getSupabaseServer();
                if (
                  adminSupabase.auth.admin &&
                  typeof adminSupabase.auth.admin.createUser === "function"
                ) {
                  const { data: newUser, error: createErr } =
                    await adminSupabase.auth.admin.createUser({
                      email: adminEmail,
                      password: adminPassword,
                      email_confirm: true,
                      app_metadata: { role: "admin" },
                      user_metadata: { name: "OTZ Administrator" },
                    });

                  if (!createErr && newUser?.user) {
                    const { data: reSignIn } = await publicSupabase.auth.signInWithPassword({
                      email: adminEmail,
                      password: adminPassword,
                    });
                    if (reSignIn?.session && reSignIn?.user) {
                      supabaseSession = reSignIn.session;
                      sbUser = reSignIn.user;
                      authenticatedViaSupabase = true;
                    }
                  } else if (
                    createErr &&
                    !isSupabaseNetworkError(createErr)
                  ) {
                    // Admin user already exists in Supabase Auth with a different password
                    supabaseRejectedCredentials = true;
                  }
                }
              } catch (provErr) {
                if (!isSupabaseNetworkError(provErr)) {
                  supabaseRejectedCredentials = true;
                }
                console.warn("Supabase admin provision notice:", provErr.message || provErr);
              }
            } else {
              supabaseRejectedCredentials = true;
            }
          }
        } catch (sbErr) {
          console.warn("Supabase Auth server error:", sbErr.message || sbErr);
        }
      }

      if (supabaseRejectedCredentials) {
        return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
      }

      // 2. Handle Supabase Authenticated User
      if (authenticatedViaSupabase && sbUser) {
        const adminSupabase = getSupabaseServer();
        let userProfile = null;

        const { data: profData, error: profErr } = await adminSupabase
          .from("profiles")
          .select("*")
          .eq("id", sbUser.id)
          .maybeSingle();

        if (profErr) {
          console.error("Supabase profile fetch error during login:", profErr.message);
          return NextResponse.json({ error: "Failed to load user profile." }, { status: 500 });
        }

        const isConfirmed = Boolean(sbUser.email_confirmed_at || sbUser.confirmed_at);

        if (profData) {
          userProfile = profData;
        } else {
          const rawAppRole =
            typeof sbUser.app_metadata?.role === "string"
              ? sbUser.app_metadata.role.trim().toLowerCase()
              : null;
          const safeDefaultRole =
            isAdminEmail && isConfirmed && rawAppRole === "admin"
              ? "admin"
              : isConfirmed && (rawAppRole === "admin" || rawAppRole === "ops")
              ? rawAppRole
              : rawAppRole === "host"
              ? "host"
              : sanitizePublicRole(sbUser.user_metadata?.role);

          const newProfile = {
            id: sbUser.id,
            email: cleanEmail,
            full_name:
              sbUser.user_metadata?.full_name ||
              sbUser.user_metadata?.name ||
              cleanEmail.split("@")[0],
            phone: sbUser.user_metadata?.phone || "",
            company:
              sbUser.user_metadata?.company ||
              (isAdminEmail && isConfirmed ? "OTZ Operations" : "Personal Account"),
            role: safeDefaultRole,
          };
          const { data: insertedProf, error: insertProfErr } = await adminSupabase
            .from("profiles")
            .insert([newProfile])
            .select()
            .maybeSingle();

          if (insertProfErr) {
            console.error("Supabase profile creation error during login:", insertProfErr.message);
            return NextResponse.json(
              { error: "Failed to initialize user profile." },
              { status: 500 }
            );
          }
          userProfile = insertedProf || newProfile;
        }

        const resolvedRole = resolveVerifiedSupabaseRole({
          sbUser,
          profile: userProfile,
          isConfirmedAdminEmail: isAdminEmail && isConfirmed && sbUser.app_metadata?.role === "admin",
        });

        if (isAccountRestricted(sbUser, userProfile)) {
          if (isAdminEmail) {
            await revokeAdminSessionsByEmail(cleanEmail, "account_restricted");
          }
          cookieStore.set("otz_session", "", { expires: new Date(0), path: "/" });
          cookieStore.set("otz_token", "", { expires: new Date(0), path: "/" });
          return NextResponse.json(
            { error: "Account is suspended or pending deletion. Please contact support." },
            { status: 403 }
          );
        }

        let token = supabaseSession?.access_token || null;
        let expiresAt = supabaseSession?.expires_at
          ? new Date(supabaseSession.expires_at * 1000).toISOString()
          : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

        if (resolvedRole === "admin" && isAdminEmail && isConfirmed) {
          const adminSession = await createRevocableAdminSession(cleanEmail, {
            actorId: sbUser.id,
            metadata: { auth_provider: "supabase_password" },
          });
          token = adminSession.token;
          expiresAt = adminSession.expiresAt;
        }

        if (!token) {
          return NextResponse.json({ error: "Authentication session missing." }, { status: 401 });
        }

        setAuthCookies(cookieStore, token, expiresAt);

        const returnedUser = sanitizeSessionUser({
          id: sbUser.id,
          account_id: sbUser.id,
          name:
            userProfile?.full_name ||
            sbUser.user_metadata?.full_name ||
            sbUser.user_metadata?.name ||
            (resolvedRole === "admin" ? "OTZ Administrator" : cleanEmail.split("@")[0]),
          email: cleanEmail,
          phone: userProfile?.phone || sbUser.user_metadata?.phone || "",
          role: resolvedRole,
          trustedRole: resolvedRole,
          company:
            userProfile?.company ||
            (resolvedRole === "admin" ? "OTZ Operations" : "Personal Account"),
          state: "verified",
          avatar_url: userProfile?.avatar_url || sbUser.user_metadata?.avatar_url || "",
          profile: userProfile,
        });

        return NextResponse.json({
          success: true,
          expiresAt,
          user: returnedUser,
        });
      }

      // 3. Configured Admin Fallback (only when Supabase is unconfigured or network unreachable)
      if (isAdminEmail) {
        if (!hasAdminEnv || !safeCompare(password, adminPassword)) {
          return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
        }

        let adminSession;
        try {
          adminSession = await createRevocableAdminSession(cleanEmail, {
            actorId: "usr-admin-1",
            metadata: { auth_provider: "configured_admin" },
          });
        } catch (err) {
          console.error("Admin session creation failed:", err.message);
          return NextResponse.json(
            { error: "Unable to establish administrator session." },
            { status: 500 }
          );
        }

        setAuthCookies(cookieStore, adminSession.token, adminSession.expiresAt);
        writeAuditLog("usr-admin-1", "admin_login", "sessions");

        return NextResponse.json({
          success: true,
          expiresAt: adminSession.expiresAt,
          user: sanitizeSessionUser({
            id: "usr-admin-1",
            account_id: "acc-admin-1",
            name: "OTZ Administrator",
            email: adminEmail,
            phone: "9999999999",
            role: "admin",
            trustedRole: "admin",
            company: "OTZ Operations",
            state: "verified",
          }),
        });
      }

      // 4. Local FileDb fallback (strictly disabled in production or when Supabase is configured)
      if (isProduction() || isServerSupabaseConfigured()) {
        return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
      }

      const localUser = db.find("users", "email", cleanEmail);
      if (
        !localUser ||
        !localUser.password_hash ||
        !verifyPassword(password, localUser.password_hash)
      ) {
        return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
      }

      const sessionToken = `sess_${crypto.randomBytes(32).toString("hex")}`;
      const sessionExpiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      db.insert("sessions", {
        user_id: localUser.id,
        token: sessionToken,
        expires_at: sessionExpiry,
        revoked_at: null,
      });

      setAuthCookies(cookieStore, sessionToken, sessionExpiry);
      const localAccount = db.find("accounts", "id", localUser.account_id);

      return NextResponse.json({
        success: true,
        expiresAt: sessionExpiry,
        user: sanitizeSessionUser(localUser, localAccount),
      });
    }

    // =========================================================================
    // 1. REGISTRATION / SIGNUP Flow (Single Authoritative Signup + Admin Block)
    // =========================================================================
    if (action === "signup" || action === "register") {
      const {
        name,
        full_name,
        email,
        password,
        phone,
        company,
        company_name,
        role = "brand",
        profileData,
      } = body;
      const finalName = (name || full_name || "").trim();
      const finalEmail = (email || "").trim().toLowerCase();
      const finalPhone = (phone || "").trim();
      const finalCompany = (company || company_name || "").trim() || "Personal Account";
      const finalRole = sanitizePublicRole(role);

      if (!finalEmail) {
        return NextResponse.json({ error: "Email address is required" }, { status: 400 });
      }

      // Block public registration with configured ADMIN_EMAIL
      const { adminEmail } = getAdminConfig();
      if (adminEmail && finalEmail === adminEmail) {
        return NextResponse.json(
          { error: "This email address is reserved and cannot be used for public registration." },
          { status: 403 }
        );
      }

      if (password) {
        if (password.length < 6) {
          return NextResponse.json(
            { error: "Password must be at least 6 characters" },
            { status: 400 }
          );
        }

        if (isServerSupabaseConfigured()) {
          const publicSupabase = getSupabasePublicServer();
          const adminSupabase = getSupabaseServer();
          const origin = new URL(request.url).origin;

          const { data: authData, error: authError } = await publicSupabase.auth.signUp({
            email: finalEmail,
            password,
            options: {
              data: {
                full_name: finalName,
                name: finalName,
                phone: finalPhone,
                company: finalCompany,
                role: finalRole,
              },
              emailRedirectTo: `${origin}/auth/callback`,
            },
          });

          if (authError) {
            return NextResponse.json({ error: authError.message }, { status: 400 });
          }

          const createdUser = authData.user;
          if (!createdUser) {
            return NextResponse.json({ error: "Unable to create account" }, { status: 400 });
          }

          // Supabase returns empty identities when email already exists and confirmation is enabled
          if (Array.isArray(createdUser.identities) && createdUser.identities.length === 0) {
            return NextResponse.json(
              { error: "An account with this email already exists. Please sign in instead." },
              { status: 409 }
            );
          }

          const { error: profErr } = await adminSupabase.from("profiles").upsert(
            [
              {
                id: createdUser.id,
                email: finalEmail,
                full_name: finalName,
                phone: finalPhone,
                company: finalCompany,
                role: finalRole,
                niche: profileData?.niche || "",
                goals: Array.isArray(profileData?.goals) ? profileData.goals : [],
                primary_goal: profileData?.primary_goal || "",
                budget_band: profileData?.budget_band || "",
                geography: profileData?.geography || "",
                timeline: profileData?.timeline || "",
              },
            ],
            { onConflict: "id" }
          );

          if (profErr) {
            console.error("Supabase profile upsert error on signup:", profErr.message);
            return NextResponse.json(
              { error: "Account created, but failed to save profile details." },
              { status: 500 }
            );
          }

          const token = authData.session?.access_token || null;
          if (token) {
            const expiresAt = authData.session?.expires_at
              ? new Date(authData.session.expires_at * 1000).toISOString()
              : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

            setAuthCookies(cookieStore, token, expiresAt);
          }

          if (!isProduction()) {
            try {
              const localAccount = db.insert("accounts", {
                id: `acc-${createdUser.id}`,
                name: finalName,
                company: finalCompany,
                role: finalRole,
                state: "verified",
              });
              db.insert("users", {
                id: createdUser.id,
                account_id: localAccount.id,
                name: finalName,
                email: finalEmail,
                phone: finalPhone,
                role: finalRole,
                password_hash: hashPassword(password),
                last_login_at: new Date().toISOString(),
              });
            } catch (_) {}
          }

          return NextResponse.json({
            success: true,
            requiresEmailConfirmation: !authData.session,
            authenticated: Boolean(token),
            user: sanitizeSessionUser({
              id: createdUser.id,
              account_id: createdUser.id,
              name: finalName,
              email: finalEmail,
              phone: finalPhone,
              company: finalCompany,
              role: finalRole,
              state: authData.session ? "verified" : "unverified",
            }),
            message: authData.session
              ? "Account created successfully!"
              : "Account created. Please check your email for confirmation.",
          });
        }

        if (isProduction()) {
          return NextResponse.json(
            { error: "Authentication service is not configured." },
            { status: 503 }
          );
        }
      }

      // Passwordless Lead Capture (LeadPopup) - saves inquiry only; account creation uses Email OTP flow
      if (!finalName || !finalEmail || !finalPhone || !finalCompany) {
        return NextResponse.json({ error: "Missing mandatory fields" }, { status: 400 });
      }

      if (isServerSupabaseConfigured()) {
        const sessionUser = await getSessionUser(request).catch(() => null);
        const authenticatedUserId =
          sessionUser?.id && isValidUuid(sessionUser.id) ? sessionUser.id : null;
        try {
          const adminSupabase = getSupabaseServer();
          let leadErr = null;
          if (finalRole === "host") {
            const vendorPayload = {
              name: finalName,
              business_name: finalCompany,
              phone: finalPhone,
              email: finalEmail,
              media_type: profileData?.mediaType || "OOH",
              status: "New",
            };
            if (authenticatedUserId) {
              vendorPayload.user_id = authenticatedUserId;
            }
            const { error: vendorErr } = await adminSupabase
              .from("vendor_submissions")
              .insert([vendorPayload]);
            leadErr = vendorErr;
          } else {
            const brandPayload = {
              name: finalName,
              company_name: finalCompany,
              phone: finalPhone,
              email: finalEmail,
              media_channel: "Onboarding Lead",
              request_details:
                profileData && typeof profileData === "object" ? profileData : {},
              status: "New",
            };
            if (authenticatedUserId) {
              brandPayload.user_id = authenticatedUserId;
            }
            const { error: brandErr } = await adminSupabase
              .from("brand_requests")
              .insert([brandPayload]);
            leadErr = brandErr;
          }

          if (leadErr) {
            console.error("Lead capture Supabase error:", leadErr.message || leadErr);
            return NextResponse.json(
              { error: "Unable to save your onboarding details. Please try again." },
              { status: 500 }
            );
          }
        } catch (leadErr) {
          console.error("Lead capture persistence error:", leadErr.message || leadErr);
          return NextResponse.json(
            { error: "Unable to save your onboarding details. Please try again." },
            { status: 500 }
          );
        }

        return NextResponse.json(
          {
            success: true,
            leadSaved: true,
            requiresAccountCreation: !sessionUser,
            message: sessionUser
              ? "Your inquiry details have been saved! Our team will review your submission and reach out shortly."
              : "Your inquiry details have been saved! Complete email verification to access your dashboard.",
          },
          { status: 200 }
        );
      }

      return NextResponse.json(
        { error: "Database service is not configured. Please try again later." },
        { status: 503 }
      );
    }

    // =========================================================================
    // 2. DEPRECATED LEGACY PHONE OTP FLOWS (Replaced by Email OTP)
    // =========================================================================
    if (action === "request-otp" || action === "verify-otp") {
      return NextResponse.json(
        {
          error:
            "Phone SMS OTP is no longer supported. Please use Email Verification or Email & Password.",
        },
        { status: 410 }
      );
    }

    // =========================================================================
    // 4. SESSION RETRIEVAL (get-session)
    // =========================================================================
    if (action === "get-session") {
      const user = await getSessionUser(request);
      if (!user) {
        return NextResponse.json({ user: null });
      }

      return NextResponse.json({
        success: true,
        user: sanitizeSessionUser(user),
      });
    }

    // =========================================================================
    // 5. SYNC OAUTH / GOOGLE PROFILE Flow
    // =========================================================================
    if (action === "sync-profile") {
      const user = await getSessionUser(request);
      if (!user) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }

      if (!isServerSupabaseConfigured()) {
        return NextResponse.json(
          { error: "Database service is not configured." },
          { status: 503 }
        );
      }

      if (!isValidUuid(user.id)) {
        return NextResponse.json({ success: true, user: sanitizeSessionUser(user) });
      }

      const supabase = getSupabaseServer();
      const { data: existingProf, error: fetchErr } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();

      if (fetchErr) {
        console.error("Sync profile lookup error:", fetchErr.message);
        return NextResponse.json({ error: "Failed to sync profile." }, { status: 500 });
      }

      if (!existingProf) {
        const safeRole = isAdminOrOps(user) ? user.role : sanitizePublicRole(user.role);
        const newProfile = {
          id: user.id,
          email: user.email,
          full_name: user.name,
          phone: user.phone || "",
          company: user.company || "Personal Account",
          role: safeRole,
          avatar_url: user.avatar_url || "",
        };
        const { error: insertErr } = await supabase.from("profiles").insert([newProfile]);
        if (insertErr) {
          console.error("Sync profile insert error:", insertErr.message);
          return NextResponse.json({ error: "Failed to initialize user profile." }, { status: 500 });
        }
      }

      return NextResponse.json({ success: true, user: sanitizeSessionUser(user) });
    }

    // =========================================================================
    // 5b. PASSWORD UPDATE Flow (Authenticated httpOnly cookie or Bearer user)
    // =========================================================================
    if (action === "update-password") {
      const user = await getSessionUser(request);
      if (!user) {
        return NextResponse.json({ error: "Authentication required." }, { status: 401 });
      }

      const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
      if (!newPassword || newPassword.length < 6) {
        return NextResponse.json(
          { error: "Password must be at least 6 characters long." },
          { status: 400 }
        );
      }

      if (isServerSupabaseConfigured() && isValidUuid(user.id)) {
        const adminSupabase = getSupabaseServer();
        const { error: pwErr } = await adminSupabase.auth.admin.updateUserById(user.id, {
          password: newPassword,
        });
        if (pwErr) {
          console.error("Supabase password update error:", pwErr.message || pwErr);
          return NextResponse.json(
            { error: pwErr.message || "Failed to update password." },
            { status: 400 }
          );
        }
        return NextResponse.json({ success: true, message: "Password updated successfully." });
      }

      if (!isProduction() && !isValidUuid(user.id)) {
        db.update("users", "id", user.id, { password_hash: hashPassword(newPassword) });
        return NextResponse.json({ success: true, message: "Password updated successfully." });
      }

      return NextResponse.json(
        { error: "Password update unavailable for this account type." },
        { status: 400 }
      );
    }

    // =========================================================================
    // 6. LOGOUT Flow (Revokes admin_sessions, Supabase/FileDb sessions, and cookies)
    // =========================================================================
    if (action === "logout") {
      const candidateTokens = new Set();
      const headerOrCookieToken = await extractSessionToken(request);
      if (headerOrCookieToken) candidateTokens.add(headerOrCookieToken);
      const sessionCookie = cookieStore.get("otz_session")?.value;
      const publicCookie = cookieStore.get("otz_token")?.value;
      if (sessionCookie) candidateTokens.add(sessionCookie);
      if (publicCookie) candidateTokens.add(publicCookie);

      for (const tok of candidateTokens) {
        if (!tok || tok === "null" || tok === "undefined") continue;
        if (tok.startsWith("otz_adm.")) {
          await revokeAdminSessionByToken(tok, "logout");
          continue;
        }
        if (isServerSupabaseConfigured()) {
          try {
            const adminSupabase = getSupabaseServer();
            if (adminSupabase.auth?.admin && typeof adminSupabase.auth.admin.signOut === "function") {
              await adminSupabase.auth.admin.signOut(tok, "global");
            }
          } catch (_) {}
        }
        if (!isProduction()) {
          try {
            const revokedAt = new Date().toISOString();
            db.update("sessions", "token", tok, { revoked_at: revokedAt });
          } catch (_) {}
        }
      }

      cookieStore.set("otz_session", "", { expires: new Date(0), path: "/" });
      cookieStore.set("otz_token", "", { expires: new Date(0), path: "/" });

      return NextResponse.json({ success: true, message: "Logged out successfully" });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error) {
    console.error("Auth API error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
