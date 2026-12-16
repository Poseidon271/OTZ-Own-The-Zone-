"use client";

import React, { useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Navbar from "@/components/Navbar";
import { UniversalAuthFlow } from "@/components/AuthModal";
import { useAuth } from "@/context/AuthContext";
import { ColumnLines } from "@/components/scrollx/column-lines";

function SignupContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const redirectTo = searchParams?.get("redirect") || "/dashboard";
  const initialRole = searchParams?.get("role") === "host" ? "host" : "brand";

  useEffect(() => {
    if (user) {
      if (user.role === "admin" || user.role === "ops") {
        router.push("/admin");
      } else {
        router.push(redirectTo);
      }
    }
  }, [user, router, redirectTo]);

  return (
    <div className="theme-dark min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)] flex flex-col relative overflow-hidden font-sans">
      <ColumnLines
        columnWidth={80}
        columnCount={16}
        radialFadeStart={30}
        radialFadeEnd={80}
        noiseOpacity={0.03}
        className="absolute inset-0 z-0 pointer-events-none"
      />

      <Navbar onLogoClick={() => router.push("/")} />

      <main className="flex-1 flex items-center justify-center p-4 pt-28 pb-16 relative z-10">
        <UniversalAuthFlow
          isModal={false}
          initialMode="signup"
          initialRole={initialRole}
          redirectTo={redirectTo}
        />
      </main>
    </div>
  );
}

export default function SignupPage() {
  return (
    <Suspense
      fallback={
        <div className="theme-dark min-h-screen bg-[var(--surface-canvas)] flex items-center justify-center text-white text-xs font-bold">
          Loading registration portal...
        </div>
      }
    >
      <SignupContent />
    </Suspense>
  );
}
