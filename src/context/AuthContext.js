"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import MdiIcon from "@/components/MdiIcon";
import { supabase, isSupabaseConfigured } from "@/lib/supabaseClient";

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalOptions, setAuthModalOptions] = useState({});
  const [mounted, setMounted] = useState(false);
  const [toast, setToast] = useState(null);

  // Sync state changes across tabs/windows and verify server session via httpOnly cookie
  const syncSession = useCallback(async (_unused = null, customUser = null) => {
    try {
      if (typeof window !== "undefined") {
        localStorage.removeItem("otz_token");
      }

      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "get-session" }),
      });

      const contentType = res.headers.get("content-type") || "";
      if (!contentType.toLowerCase().includes("application/json")) {
        const preview = (await res.text().catch(() => "")).slice(0, 120);
        console.error(
          `Session sync failed: /api/auth returned HTTP ${res.status} with non-JSON content-type (${contentType || "unknown"})${preview ? ` — ${preview}` : ""}`
        );
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        console.error(
          `Session sync failed: /api/auth returned HTTP ${res.status}: ${data?.error || "Unknown error"}`
        );
        return;
      }

      if (data.user) {
        setUser(data.user);
        if (typeof window !== "undefined") {
          localStorage.setItem("otz_user", JSON.stringify(data.user));
        }
      } else if (customUser) {
        // Fallback user if server sync has slight latency during OAuth transition
        const fallbackUser = {
          id: customUser.id,
          account_id: customUser.id,
          email: customUser.email,
          name: customUser.user_metadata?.full_name || customUser.user_metadata?.name || customUser.email?.split("@")[0] || "User",
          phone: customUser.user_metadata?.phone || "",
          company: customUser.user_metadata?.company || "Personal Account",
          role: customUser.user_metadata?.role === "host" ? "host" : "brand",
          state: "verified"
        };
        setUser(fallbackUser);
        if (typeof window !== "undefined") {
          localStorage.setItem("otz_user", JSON.stringify(fallbackUser));
        }
      } else {
        setUser(null);
        if (typeof window !== "undefined") {
          localStorage.removeItem("otz_user");
          localStorage.removeItem("otz_token");
        }
      }
    } catch (e) {
      console.error("Failed to sync session context", e);
    } finally {
      setLoading(false);
      setMounted(true);
    }
  }, []);

  useEffect(() => {
    // 1. Eager restore from localStorage via microtask to avoid sync effect setState
    if (typeof window !== "undefined") {
      queueMicrotask(() => {
        try {
          const savedUserStr = localStorage.getItem("otz_user");
          if (savedUserStr) {
            const savedUser = JSON.parse(savedUserStr);
            if (savedUser && savedUser.id) {
              setUser(savedUser);
            }
          }
        } catch (_) {}
      });
    }

    // 2. Validate authoritative session with server
    queueMicrotask(() => {
      syncSession();
    });

    // 3. Supabase Auth state listener (for OAuth / recovery transitions only; no localStorage otz_token)
    let authSubscription = null;
    if (isSupabaseConfigured()) {
      const { data: { subscription } } = supabase.auth.onAuthStateChange(
        async (event, newSession) => {
          setSession(null);
          if (newSession?.user && event !== "INITIAL_SESSION") {
            syncSession(null, newSession.user);
          } else if (event === "SIGNED_OUT") {
            setUser(null);
            setSession(null);
            if (typeof window !== "undefined") {
              localStorage.removeItem("otz_user");
              localStorage.removeItem("otz_token");
            }
          }
        }
      );
      authSubscription = subscription;
    }

    // 4. Custom cross-tab / window events
    const handleAuthChange = () => {
      syncSession();
    };
    const handleOpenModal = (e) => {
      if (e?.detail && typeof e.detail === "object") {
        setAuthModalOptions(e.detail);
      } else {
        setAuthModalOptions({});
      }
      setIsAuthModalOpen(true);
    };

    window.addEventListener("auth-state-change", handleAuthChange);
    window.addEventListener("open-auth-modal", handleOpenModal);

    return () => {
      if (authSubscription) authSubscription.unsubscribe();
      window.removeEventListener("auth-state-change", handleAuthChange);
      window.removeEventListener("open-auth-modal", handleOpenModal);
    };
  }, [syncSession]);

  // Auto-dismiss toast
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => {
        setToast(null);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const showToast = (message, type = "success") => {
    setToast({ message, type });
  };

  // 1. Password / Supabase Login (httpOnly cookie via authoritative server authentication)
  const loginWithPassword = async (email, password) => {
    try {
      const cleanEmail = (email || "").trim().toLowerCase();

      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "login-password", email: cleanEmail, password }),
      });
      const data = await res.json();
      if (res.ok && data.success && data.user) {
        setSession(null);
        setUser(data.user);
        setLoading(false);
        if (typeof window !== "undefined") {
          localStorage.setItem("otz_user", JSON.stringify(data.user));
          localStorage.removeItem("otz_token");
        }
        setIsAuthModalOpen(false);
        showToast(`Welcome back, ${data.user.name || "Member"}!`);
        window.dispatchEvent(new Event("auth-state-change"));
        return { success: true, user: data.user };
      }
      return data;
    } catch (err) {
      return { error: "Authentication connection failed." };
    }
  };

  // 2. Email & Password Sign Up (httpOnly cookie via single authoritative server signup)
  const signUpWithPassword = async ({ name, email, password, phone = "", company = "", role = "brand" }) => {
    try {
      const cleanEmail = (email || "").trim().toLowerCase();
      const cleanName = (name || "").trim();
      const cleanPhone = (phone || "").trim();
      const cleanCompany = (company || "").trim() || "Personal Account";
      const safeRole = role === "host" ? "host" : "brand";

      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "signup",
          name: cleanName,
          email: cleanEmail,
          password,
          phone: cleanPhone,
          company: cleanCompany,
          role: safeRole,
        })
      });

      const data = await res.json();
      if (res.ok && data.success && data.user) {
        setSession(null);
        const isSignedIn = Boolean(data.authenticated || !data.requiresEmailConfirmation);
        if (isSignedIn) {
          setUser(data.user);
          if (typeof window !== "undefined") {
            localStorage.setItem("otz_user", JSON.stringify(data.user));
            localStorage.removeItem("otz_token");
          }
          window.dispatchEvent(new Event("auth-state-change"));
        }

        setLoading(false);
        setIsAuthModalOpen(false);
        showToast(
          isSignedIn
            ? `Account created! Welcome to OTZ, ${data.user.name}.`
            : data.message || "Account created. Please verify your email."
        );
        return {
          success: true,
          requiresEmailConfirmation: Boolean(data.requiresEmailConfirmation),
          message: data.message,
          user: data.user,
        };
      }
      return data;
    } catch (err) {
      return { error: "Failed to create account. Please try again." };
    }
  };

  // 3. Continue with Google OAuth (PKCE via /auth/callback)
  const loginWithGoogle = async (redirectTo = "/dashboard", role = "brand") => {
    try {
      const safeRedirect =
        typeof redirectTo === "string" &&
        redirectTo.startsWith("/") &&
        !redirectTo.startsWith("//") &&
        !redirectTo.includes("\\")
          ? redirectTo
          : "/dashboard";
      const safeRole = role === "host" ? "host" : "brand";

      if (typeof window !== "undefined") {
        localStorage.setItem("post_login_redirect", safeRedirect);
        const isHttps = window.location?.protocol === "https:";
        const secureFlag = isHttps ? "; Secure" : "";
        document.cookie = `otz_oauth_next=${encodeURIComponent(
          safeRedirect
        )}; Max-Age=600; Path=/; SameSite=Lax${secureFlag}`;
        document.cookie = `otz_oauth_role=${encodeURIComponent(
          safeRole
        )}; Max-Age=600; Path=/; SameSite=Lax${secureFlag}`;
      }

      if (!isSupabaseConfigured()) {
        showToast("Google OAuth requires active Supabase configuration.", "error");
        return { error: "Supabase not configured." };
      }

      // Use clean path without query params so Supabase exact-URL redirect allow-lists always match
      const callbackUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}/auth/callback`
          : "/auth/callback";

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: callbackUrl,
          queryParams: {
            access_type: "offline",
            prompt: "consent",
          },
        },
      });

      if (error) {
        showToast(error.message, "error");
        return { error: error.message };
      }

      return { success: true, data };
    } catch (err) {
      return { error: "Google authentication could not be initiated." };
    }
  };

  // 4. Forgot / Reset Password
  const resetPassword = async (email) => {
    try {
      const cleanEmail = (email || "").trim().toLowerCase();
      if (!cleanEmail) {
        return { error: "Please enter your email address" };
      }

      if (isSupabaseConfigured()) {
        const redirectTo = typeof window !== "undefined" 
          ? `${window.location.origin}/auth/callback?type=recovery&next=${encodeURIComponent("/reset-password")}` 
          : "/reset-password";

        const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
          redirectTo,
        });

        if (error) {
          return { error: error.message };
        }

        showToast("Password reset instructions dispatched to your email.", "info");
        return { success: true, message: "Check your email for the password reset link." };
      }

      return { error: "Password reset service unavailable." };
    } catch (err) {
      return { error: "Unable to process password reset request." };
    }
  };

  // 5. Update Password (from Reset Password page or Account Settings)
  const updatePassword = async (newPassword) => {
    try {
      if (!newPassword || newPassword.length < 6) {
        return { error: "Password must be at least 6 characters long." };
      }

      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "update-password", newPassword }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast("Password updated successfully!");
        return { success: true };
      }

      if (res.status === 401 && isSupabaseConfigured()) {
        const { error } = await supabase.auth.updateUser({
          password: newPassword,
        });

        if (error) {
          return { error: error.message };
        }

        showToast("Password updated successfully!");
        return { success: true };
      }

      return { error: data.error || "Failed to update password." };
    } catch (err) {
      return { error: "Failed to update password." };
    }
  };

  // 6. Update User Profile
  const updateProfile = async (profileData) => {
    try {
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "update-profile", ...profileData })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setUser(data.user);
        if (typeof window !== "undefined") {
          localStorage.setItem("otz_user", JSON.stringify(data.user));
        }
        showToast("Profile changes saved successfully!");
        return { success: true, user: data.user };
      }

      return { error: data.error || "Failed to update profile." };
    } catch (err) {
      return { error: "Profile update connection error." };
    }
  };

  const openAuthModal = useCallback((options = {}) => {
    setAuthModalOptions(options && typeof options === "object" ? options : {});
    setIsAuthModalOpen(true);
  }, []);

  // 7. Verified Email Registration Completion Sync
  const completeVerifiedRegistration = useCallback(
    async (userData) => {
      if (userData) {
        setUser(userData);
        setLoading(false);
        if (typeof window !== "undefined") {
          localStorage.setItem("otz_user", JSON.stringify(userData));
          localStorage.removeItem("otz_token");
        }
        setIsAuthModalOpen(false);
        showToast(`Account verified! Welcome to OTZ, ${userData.name || "Member"}.`);
        window.dispatchEvent(new Event("auth-state-change"));
      } else {
        await syncSession();
      }
    },
    [syncSession]
  );

  // 8. Log Out
  const logout = async () => {
    try {
      if (isSupabaseConfigured()) {
        try {
          await supabase.auth.signOut();
        } catch (e) {
          console.warn("Supabase signOut error:", e);
        }
      }

      await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "logout" }),
      });
      setUser(null);
      setSession(null);
      setLoading(false);
      if (typeof window !== "undefined") {
        localStorage.removeItem("otz_user");
        localStorage.removeItem("otz_token");
        localStorage.removeItem("otz_guest_cart");
        localStorage.removeItem("otz_bag");
        localStorage.removeItem("otz_media_cart");
      }
      showToast("Logged out successfully.", "info");

      // Redirect to home page
      window.location.href = "/";
    } catch (err) {
      console.error(err);
    }
  };

  const isAdmin = user?.role === "admin" || user?.role === "ops";

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        loading,
        mounted,
        isAdmin,
        isAuthModalOpen,
        setIsAuthModalOpen,
        authModalOptions,
        openAuthModal,
        completeVerifiedRegistration,
        loginWithPassword,
        signUpWithPassword,
        loginWithGoogle,
        resetPassword,
        updatePassword,
        updateProfile,
        logout,
        syncSession,
        toast,
        showToast,
      }}
    >
      {children}

      {/* Premium Toast Notification System */}
      {toast && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[100] w-full max-w-sm px-4 animate-toast-slide-in pointer-events-none no-print">
          <div
            className="flex items-center gap-3 px-4 py-3 rounded-xl border shadow-xl bg-[#0B1E3B] border-[#1E375C] text-white pointer-events-auto"
            style={{
              borderLeft: `4px solid ${toast.type === "success" ? "#2BD67B" : toast.type === "error" ? "#D64545" : "#FF5A1F"}`,
            }}
          >
            {toast.type === "success" ? (
              <MdiIcon name="check-circle-outline" className="text-lg text-[#2BD67B] shrink-0" />
            ) : toast.type === "error" ? (
              <MdiIcon name="alert-circle-outline" className="text-lg text-[#D64545] shrink-0" />
            ) : (
              <MdiIcon name="information-outline" className="text-lg text-[var(--action-primary)] shrink-0" />
            )}
            <p className="text-xs font-bold tracking-wide flex-1">{toast.message}</p>
          </div>
        </div>
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

