"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import MdiIcon from "@/components/MdiIcon";
import { useAuth } from "@/context/AuthContext";

function getSafeRedirectPath(rawPath, fallback = "") {
  if (
    typeof rawPath === "string" &&
    rawPath.startsWith("/") &&
    !rawPath.startsWith("//") &&
    !rawPath.includes("\\")
  ) {
    return rawPath;
  }
  return fallback;
}

export function UniversalAuthFlow({
  initialMode = "login",
  initialRole = "brand",
  initialEmail = "",
  redirectTo = "",
  initialError = "",
  onRequestClose = null,
  isModal = false,
}) {
  const router = useRouter();
  const {
    loginWithPassword,
    completeVerifiedRegistration,
    loginWithGoogle,
    resetPassword,
  } = useAuth();

  const [mode, setMode] = useState(
    initialMode === "signup" || initialMode === "forgot" ? initialMode : "login"
  );
  const [role, setRole] = useState(initialRole === "host" ? "host" : "brand");
  const [signupStep, setSignupStep] = useState("email"); // "email" | "otp" | "details"

  const [email, setEmail] = useState(initialEmail || "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [otpCode, setOtpCode] = useState("");
  const [completionToken, setCompletionToken] = useState("");
  const [resendCooldown, setResendCooldown] = useState(0);

  const [fullName, setFullName] = useState("");
  const [company, setCompany] = useState("");
  const [phone, setPhone] = useState("");

  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errors, setErrors] = useState(initialError ? { general: initialError } : {});
  const [infoBanner, setInfoBanner] = useState("");
  const [success, setSuccess] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");

  // Countdown timer for OTP resend cooldown
  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const timer = setTimeout(() => setResendCooldown((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const navigateAfterAuth = (authedUser, fallbackRoute = "/dashboard") => {
    if (typeof onRequestClose === "function") {
      onRequestClose();
    }
    const storedRedirect =
      typeof window !== "undefined" ? localStorage.getItem("post_login_redirect") : "";
    const safeDestination = getSafeRedirectPath(
      redirectTo || storedRedirect,
      ""
    );
    if (typeof window !== "undefined" && storedRedirect) {
      localStorage.removeItem("post_login_redirect");
    }

    if (authedUser?.role === "admin" || authedUser?.role === "ops") {
      router.push("/admin");
      return;
    }
    if (safeDestination) {
      router.push(safeDestination);
      return;
    }
    if (isModal) {
      router.refresh();
    } else {
      router.push(fallbackRoute);
    }
  };

  const handleModeSwitch = (nextMode) => {
    setErrors({});
    setInfoBanner("");
    setSuccess(false);
    setPassword("");
    setConfirmPassword("");
    if (nextMode === "signup") {
      setSignupStep("email");
      setOtpCode("");
      setCompletionToken("");
    }
    setMode(nextMode);
  };

  const handleGoogleAuth = async () => {
    setErrors({});
    setGoogleLoading(true);
    try {
      const targetRedirect = getSafeRedirectPath(redirectTo, "/dashboard");
      const res = await loginWithGoogle(targetRedirect, role);
      if (res?.error) {
        setErrors({ general: res.error });
        setGoogleLoading(false);
      }
    } catch {
      setErrors({ general: "Google authentication could not be initiated." });
      setGoogleLoading(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setErrors({});
    setInfoBanner("");

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrors({ email: "Please enter a valid work email address." });
      return;
    }
    if (!password) {
      setErrors({ password: "Password is required." });
      return;
    }

    setLoading(true);
    try {
      const result = await loginWithPassword(cleanEmail, password);
      if (result.success) {
        setSuccess(true);
        setSuccessMessage("Access authorized. Loading your OTZ workspace...");
        setTimeout(() => navigateAfterAuth(result.user, "/dashboard"), 500);
      } else {
        setErrors({
          general: result.error || "Authentication failed. Please check your credentials.",
        });
      }
    } catch {
      setErrors({ general: "Server connection failed. Please try again." });
    } finally {
      setLoading(false);
    }
  };

  const handleStartEmailSignup = async (e) => {
    e.preventDefault();
    setErrors({});
    setInfoBanner("");

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrors({ email: "Please enter a valid work email address." });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "start-email-auth",
          email: cleanEmail,
          role,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (data?.retryAfterSeconds) {
          setResendCooldown(Number(data.retryAfterSeconds));
        }
        setErrors({ general: data.error || "Unable to send verification code." });
        return;
      }

      if (data.accountExists || data.nextStep === "password") {
        setMode("login");
        setPassword("");
        setInfoBanner(
          "An account already exists for this email. Please sign in with your password."
        );
        return;
      }

      setResendCooldown(Number(data.resendCooldownSeconds || 60));
      setOtpCode("");
      setSignupStep("otp");
    } catch {
      setErrors({ general: "Unable to connect to verification service. Please try again." });
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || loading) return;
    setErrors({});
    setLoading(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "send-email-otp",
          email: email.trim().toLowerCase(),
          role,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data?.retryAfterSeconds) {
          setResendCooldown(Number(data.retryAfterSeconds));
        }
        setErrors({ verify: data.error || "Unable to resend verification code." });
        return;
      }
      setResendCooldown(Number(data.resendCooldownSeconds || 60));
      setInfoBanner("A fresh 6-digit verification code has been sent to your inbox.");
    } catch {
      setErrors({ verify: "Failed to resend verification code." });
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setErrors({});
    setInfoBanner("");

    const cleanCode = otpCode.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setErrors({ verify: "Please enter the 6-digit verification code from your email." });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "verify-email-otp",
          email: email.trim().toLowerCase(),
          code: cleanCode,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.verified || !data.completionToken) {
        setErrors({ verify: data.error || "Invalid verification code." });
        return;
      }

      setCompletionToken(data.completionToken);
      if (data.intendedRole === "host" || data.intendedRole === "brand") {
        setRole(data.intendedRole);
      }
      setSignupStep("details");
    } catch {
      setErrors({ verify: "Verification request failed. Please try again." });
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteRegistration = async (e) => {
    e.preventDefault();
    setErrors({});

    if (!fullName.trim()) {
      setErrors({ fullName: "Full name is required." });
      return;
    }
    if (phone && !/^\d{7,15}$/.test(phone.replace(/\D/g, ""))) {
      setErrors({ phone: "Please enter a valid phone number." });
      return;
    }
    if (!password || password.length < 8) {
      setErrors({ password: "Password must be at least 8 characters long." });
      return;
    }
    if (password !== confirmPassword) {
      setErrors({ confirmPassword: "Passwords do not match." });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "complete-email-registration",
          email: email.trim().toLowerCase(),
          completionToken,
          name: fullName.trim(),
          company: company.trim() || "Personal Account",
          phone: phone.trim(),
          password,
          role,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success) {
        setErrors({ general: data.error || "Unable to complete registration." });
        return;
      }

      await completeVerifiedRegistration(data.user);
      setSuccess(true);
      setSuccessMessage("Account verified and created! Opening your dashboard...");
      setTimeout(() => navigateAfterAuth(data.user, "/dashboard"), 500);
    } catch {
      setErrors({ general: "Server connection error. Please try again." });
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    setErrors({});
    setInfoBanner("");

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrors({ email: "Please enter a valid email address." });
      return;
    }

    setLoading(true);
    try {
      const result = await resetPassword(cleanEmail);
      if (result.success) {
        setSuccess(true);
        setSuccessMessage(
          `Password recovery instructions dispatched to ${cleanEmail}. Please check your inbox.`
        );
      } else {
        setErrors({ general: result.error || "Unable to send reset instructions." });
      }
    } catch {
      setErrors({ general: "Password reset request failed." });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="relative w-full max-w-3xl bg-[#0B162C] rounded-2xl shadow-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 animate-scale-up border border-slate-800"
      style={{ borderRadius: "14px" }}
    >
      {isModal && typeof onRequestClose === "function" && (
        <button
          type="button"
          onClick={onRequestClose}
          className="absolute top-4 right-4 text-white hover:text-slate-300 p-2 rounded-lg hover:bg-slate-800/70 transition-colors z-20 cursor-pointer"
          aria-label="Close modal"
        >
          <MdiIcon name="close" className="text-xl" />
        </button>
      )}

      {/* Left Brand Panel */}
      <div className="hidden md:flex md:col-span-5 bg-[#081021] border-r border-slate-800 p-8 flex-col justify-between text-white relative">
        <div className="space-y-6">
          <div className="flex items-center gap-2">
            <svg
              className="w-7 h-7 text-[#F95716]"
              viewBox="0 0 100 100"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <rect x="10" y="10" width="80" height="80" rx="14" stroke="currentColor" strokeWidth="6" />
              <circle cx="50" cy="50" r="22" stroke="currentColor" strokeWidth="6" />
            </svg>
            <span className="font-display font-black tracking-widest text-white text-lg">
              OWN THE ZONE
            </span>
          </div>

          <p className="text-xs text-slate-300 leading-relaxed font-semibold">
            &ldquo;Connecting premium advertisers with audited, high-recall media assets across India.&rdquo;
          </p>

          <div className="space-y-2 pt-3 border-t border-slate-800 text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <MdiIcon name="check-decagram" className="text-[#F95716] text-sm shrink-0" />
              <span>Verified media inventory</span>
            </div>
            <div className="flex items-center gap-2">
              <MdiIcon name="shield-check" className="text-[#F95716] text-sm shrink-0" />
              <span>Email-verified workspace security</span>
            </div>
            <div className="flex items-center gap-2">
              <MdiIcon name="lightning-bolt" className="text-[#F95716] text-sm shrink-0" />
              <span>Direct rate cards &amp; instant proposals</span>
            </div>
          </div>
        </div>

        <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">
          ★ {role === "host" ? "Media Owner Portal" : "Brand & Agency Portal"}
        </div>
      </div>

      {/* Right Auth State Machine Panel */}
      <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-center bg-[#0B162C] text-left text-white">
        {success ? (
          <div className="text-center py-8 space-y-3 animate-fade-in">
            <div className="h-12 w-12 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center mx-auto text-2xl border border-emerald-500/30">
              <MdiIcon name="check-bold" />
            </div>
            <h3 className="text-xl font-bold text-white">Success</h3>
            <p className="text-xs text-slate-400">{successMessage}</p>
            {mode === "forgot" && (
              <button
                type="button"
                onClick={() => handleModeSwitch("login")}
                className="inline-flex items-center justify-center h-10 px-6 mt-4 rounded-lg bg-[#F95716] hover:bg-[#E0480B] text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Return to Sign In
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Header & Mode Tabs */}
            {mode !== "forgot" && (
              <div className="flex gap-1 p-1 rounded-lg bg-[#081021] border border-slate-800">
                <button
                  type="button"
                  onClick={() => handleModeSwitch("login")}
                  className={`flex-1 py-2 text-xs font-bold rounded-md transition-colors cursor-pointer ${
                    mode === "login"
                      ? "bg-[#F95716] text-white shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch("signup")}
                  className={`flex-1 py-2 text-xs font-bold rounded-md transition-colors cursor-pointer ${
                    mode === "signup"
                      ? "bg-[#F95716] text-white shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Create Account
                </button>
              </div>
            )}

            <div>
              <h3 className="text-xl font-black font-display text-white">
                {mode === "login" && "Sign In to Your Account"}
                {mode === "signup" && signupStep === "email" && "Create Your OTZ Account"}
                {mode === "signup" && signupStep === "otp" && "Verify Your Email"}
                {mode === "signup" && signupStep === "details" && "Complete Your Profile"}
                {mode === "forgot" && "Recover Your Password"}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {mode === "login" &&
                  "Enter your registered email and password to access your dashboard."}
                {mode === "signup" &&
                  signupStep === "email" &&
                  "Enter your work email. We will send a 6-digit verification code before creating your account."}
                {mode === "signup" &&
                  signupStep === "otp" &&
                  `Enter the 6-digit code sent to ${email.trim().toLowerCase()}.`}
                {mode === "signup" &&
                  signupStep === "details" &&
                  "Email verified. Choose a password and set up your workspace details."}
                {mode === "forgot" && "We will dispatch password reset instructions to your email."}
              </p>
            </div>

            {infoBanner && (
              <div className="p-3 bg-[#132240] border border-[#F95716]/40 rounded-lg text-xs text-slate-200 font-semibold flex items-center gap-2 animate-fade-in">
                <MdiIcon name="information-outline" className="text-base text-[#F95716] shrink-0" />
                <span>{infoBanner}</span>
              </div>
            )}

            {errors.general && (
              <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-300 font-semibold flex items-center gap-2 animate-fade-in">
                <MdiIcon name="alert-circle-outline" className="text-base text-red-400 shrink-0" />
                <span>{errors.general}</span>
              </div>
            )}

            {/* Google OAuth (Login & Initial Signup Step) */}
            {(mode === "login" || (mode === "signup" && signupStep === "email")) && (
              <>
                <button
                  type="button"
                  onClick={handleGoogleAuth}
                  disabled={googleLoading || loading}
                  className="w-full flex items-center justify-center gap-3 bg-[#132240] hover:bg-slate-800 text-white font-bold text-xs h-10 px-4 rounded-lg border border-slate-700 transition-colors focus:outline-none focus:ring-1 focus:ring-[#F95716] cursor-pointer disabled:opacity-60"
                >
                  {googleLoading ? (
                    <span className="text-xs text-slate-300">Connecting to Google...</span>
                  ) : (
                    <>
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                        <path
                          fill="#4285F4"
                          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                        />
                      </svg>
                      <span>Continue with Google</span>
                    </>
                  )}
                </button>

                <div className="flex items-center gap-3">
                  <div className="flex-1 h-[1px] bg-slate-800" />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Or with email
                  </span>
                  <div className="flex-1 h-[1px] bg-slate-800" />
                </div>
              </>
            )}

            {/* LOGIN FORM */}
            {mode === "login" && (
              <form onSubmit={handleLogin} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-300 uppercase">Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full h-10 px-3.5 rounded-lg bg-[#132240] border border-slate-700/80 text-white placeholder-slate-500 text-sm transition-colors focus:outline-none focus:border-[#F95716] focus:ring-1 focus:ring-[#F95716]"
                  />
                  {errors.email && <p className="text-[10px] text-red-400 font-bold">{errors.email}</p>}
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold text-slate-300 uppercase">Password</label>
                    <button
                      type="button"
                      onClick={() => handleModeSwitch("forgot")}
                      className="text-[11px] font-bold text-[#F95716] hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full h-10 px-3.5 pr-10 rounded-lg bg-[#132240] border border-slate-700/80 text-white placeholder-slate-500 text-sm transition-colors focus:outline-none focus:border-[#F95716] focus:ring-1 focus:ring-[#F95716]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((p) => !p)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      <MdiIcon name={showPassword ? "eye-off-outline" : "eye-outline"} className="text-lg" />
                    </button>
                  </div>
                  {errors.password && <p className="text-[10px] text-red-400 font-bold">{errors.password}</p>}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-[#F95716] hover:bg-[#E0480B] text-white font-bold text-sm transition-colors shadow-lg focus:outline-none focus:ring-2 focus:ring-[#F95716]/60 cursor-pointer disabled:opacity-50"
                >
                  {loading ? "Signing In..." : "Sign In"}
                </button>
              </form>
            )}

            {/* SIGNUP STEP 1: EMAIL & ACCOUNT TYPE */}
            {mode === "signup" && signupStep === "email" && (
              <form onSubmit={handleStartEmailSignup} className="space-y-3.5">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setRole("brand")}
                    className={`py-2 px-3 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                      role === "brand"
                        ? "bg-[#F95716]/15 border-[#F95716] text-white"
                        : "bg-[#132240] border-slate-700 text-slate-300 hover:border-slate-500"
                    }`}
                  >
                    Brand / Advertiser
                  </button>
                  <button
                    type="button"
                    onClick={() => setRole("host")}
                    className={`py-2 px-3 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                      role === "host"
                        ? "bg-[#F95716]/15 border-[#F95716] text-white"
                        : "bg-[#132240] border-slate-700 text-slate-300 hover:border-slate-500"
                    }`}
                  >
                    Media Owner / Host
                  </button>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-300 uppercase">Work Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full h-10 px-3.5 rounded-lg bg-[#132240] border border-slate-700/80 text-white placeholder-slate-500 text-sm transition-colors focus:outline-none focus:border-[#F95716] focus:ring-1 focus:ring-[#F95716]"
                  />
                  {errors.email && <p className="text-[10px] text-red-400 font-bold">{errors.email}</p>}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-[#F95716] hover:bg-[#E0480B] text-white font-bold text-sm transition-colors shadow-lg focus:outline-none focus:ring-2 focus:ring-[#F95716]/60 cursor-pointer disabled:opacity-50"
                >
                  {loading ? "Sending Verification Code..." : "Verify Email & Continue"}
                </button>
              </form>
            )}

            {/* SIGNUP STEP 2: REAL EMAIL OTP VERIFICATION */}
            {mode === "signup" && signupStep === "otp" && (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-300 uppercase">
                    6-Digit Verification Code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="000000"
                    className="w-full text-center h-12 bg-[#132240] border border-slate-700/80 text-white placeholder-slate-500 rounded-lg text-xl font-bold tracking-[0.4em] focus:outline-none focus:border-[#F95716] focus:ring-1 focus:ring-[#F95716]"
                  />
                  {errors.verify && (
                    <p className="text-xs text-red-400 font-bold text-center">{errors.verify}</p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-[#F95716] hover:bg-[#E0480B] text-white font-bold text-sm transition-colors shadow-lg focus:outline-none focus:ring-2 focus:ring-[#F95716]/60 cursor-pointer disabled:opacity-50"
                >
                  {loading ? "Verifying Code..." : "Verify Email Code"}
                </button>

                <div className="flex items-center justify-between text-xs pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setErrors({});
                      setSignupStep("email");
                    }}
                    className="text-slate-400 hover:text-white font-semibold cursor-pointer"
                  >
                    Change Email
                  </button>
                  <button
                    type="button"
                    disabled={resendCooldown > 0 || loading}
                    onClick={handleResendOtp}
                    className="text-[#F95716] hover:underline font-bold cursor-pointer disabled:text-slate-500 disabled:no-underline disabled:cursor-not-allowed"
                  >
                    {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend Code"}
                  </button>
                </div>
              </form>
            )}

            {/* SIGNUP STEP 3: PROFILE & PASSWORD CREATION */}
            {mode === "signup" && signupStep === "details" && (
              <form onSubmit={handleCompleteRegistration} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-300 uppercase">Full Name</label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Aarav Mehta"
                      className="w-full h-10 px-3 rounded-lg bg-[#132240] border border-slate-700/80 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-[#F95716]"
                    />
                    {errors.fullName && <p className="text-[10px] text-red-400 font-bold">{errors.fullName}</p>}
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-300 uppercase">
                      {role === "host" ? "Media Network" : "Company"}
                    </label>
                    <input
                      type="text"
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                      placeholder={role === "host" ? "Apex OOH Media" : "Acme Brands"}
                      className="w-full h-10 px-3 rounded-lg bg-[#132240] border border-slate-700/80 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-[#F95716]"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-300 uppercase">
                    Phone Number (Optional)
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="9876543210"
                    className="w-full h-10 px-3 rounded-lg bg-[#132240] border border-slate-700/80 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-[#F95716]"
                  />
                  {errors.phone && <p className="text-[10px] text-red-400 font-bold">{errors.phone}</p>}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-300 uppercase">
                      Password (8+ chars)
                    </label>
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full h-10 px-3 rounded-lg bg-[#132240] border border-slate-700/80 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-[#F95716]"
                    />
                    {errors.password && <p className="text-[10px] text-red-400 font-bold">{errors.password}</p>}
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-300 uppercase">
                      Confirm Password
                    </label>
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full h-10 px-3 rounded-lg bg-[#132240] border border-slate-700/80 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-[#F95716]"
                    />
                    {errors.confirmPassword && (
                      <p className="text-[10px] text-red-400 font-bold">{errors.confirmPassword}</p>
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-[#F95716] hover:bg-[#E0480B] text-white font-bold text-sm transition-colors shadow-lg focus:outline-none focus:ring-2 focus:ring-[#F95716]/60 cursor-pointer disabled:opacity-50"
                >
                  {loading ? "Creating Account..." : "Complete Registration"}
                </button>
              </form>
            )}

            {/* FORGOT PASSWORD FORM */}
            {mode === "forgot" && (
              <form onSubmit={handleForgotPassword} className="space-y-4">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-300 uppercase">
                    Registered Email
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full h-10 px-3.5 rounded-lg bg-[#132240] border border-slate-700/80 text-white placeholder-slate-500 text-sm transition-colors focus:outline-none focus:border-[#F95716] focus:ring-1 focus:ring-[#F95716]"
                  />
                  {errors.email && <p className="text-[10px] text-red-400 font-bold">{errors.email}</p>}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-[#F95716] hover:bg-[#E0480B] text-white font-bold text-sm transition-colors shadow-lg focus:outline-none focus:ring-2 focus:ring-[#F95716]/60 cursor-pointer disabled:opacity-50"
                >
                  {loading ? "Dispatching..." : "Send Reset Link"}
                </button>

                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => handleModeSwitch("login")}
                    className="text-xs text-[#F95716] hover:underline font-bold cursor-pointer"
                  >
                    Back to Sign In
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function AuthModal() {
  const { isAuthModalOpen, setIsAuthModalOpen, authModalOptions } = useAuth();

  if (!isAuthModalOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto animate-fade-in no-print">
      <div
        className="fixed inset-0 bg-[#0B1E3B]/75 backdrop-blur-md transition-opacity duration-300"
        onClick={() => setIsAuthModalOpen(false)}
      />
      <div className="relative z-10 w-full max-w-3xl">
        <UniversalAuthFlow
          key={`${authModalOptions?.mode || "login"}:${authModalOptions?.role || "brand"}:${authModalOptions?.email || ""}`}
          isModal={true}
          initialMode={authModalOptions?.mode || "login"}
          initialRole={authModalOptions?.role || "brand"}
          initialEmail={authModalOptions?.email || ""}
          redirectTo={authModalOptions?.redirectTo || ""}
          onRequestClose={() => setIsAuthModalOpen(false)}
        />
      </div>
    </div>
  );
}
