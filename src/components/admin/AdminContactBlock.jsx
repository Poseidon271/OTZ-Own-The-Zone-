"use client";

import React, { useState } from "react";
import MdiIcon from "@/components/MdiIcon";

function cleanContactValue(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed === "—" || trimmed === "-") return "";
  return trimmed;
}

function buildTelHref(phone) {
  const sanitized = phone.replace(/[^\d+]/g, "");
  return sanitized ? `tel:${sanitized}` : `tel:${phone}`;
}

export default function AdminContactBlock({
  name,
  email,
  phone,
  company,
  companyLabel = "Company / Organisation",
}) {
  const [copiedField, setCopiedField] = useState(null);

  const cleanName = cleanContactValue(name);
  const cleanEmail = cleanContactValue(email);
  const cleanPhone = cleanContactValue(phone);
  const cleanCompany = cleanContactValue(company);

  const handleCopy = async (field, value) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  return (
    <div className="p-4 rounded-xl bg-[#0B1E3B]/80 border border-[var(--border-default)] space-y-3 text-xs">
      <div className="flex items-center justify-between border-b border-white/10 pb-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-[#FF5A1F]">
          Direct Contact Information
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Contact Person */}
        <div className="space-y-1">
          <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1">
            <MdiIcon name="account-outline" className="text-xs text-[#FF5A1F]" />
            Contact Person
          </span>
          <p className="text-sm font-bold text-white break-words">
            {cleanName || "Not provided"}
          </p>
        </div>

        {/* Company / Publication */}
        {companyLabel && (
          <div className="space-y-1">
            <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1">
              <MdiIcon name="office-building-outline" className="text-xs text-[#B8C7D9]" />
              {companyLabel}
            </span>
            <p className="text-sm font-bold text-white break-words">
              {cleanCompany || "Not provided"}
            </p>
          </div>
        )}

        {/* Email Address + Actions */}
        <div className="space-y-1.5">
          <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1">
            <MdiIcon name="email-outline" className="text-xs text-[#FF5A1F]" />
            Email Address
          </span>
          <p className="text-xs font-mono font-bold text-white break-all">
            {cleanEmail || <span className="text-slate-400 font-sans font-normal">Not provided</span>}
          </p>
          {cleanEmail && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <a
                href={`mailto:${cleanEmail}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#FF5A1F]/15 hover:bg-[#FF5A1F]/25 text-[#FF5A1F] border border-[#FF5A1F]/30 text-[11px] font-bold transition-colors"
              >
                <MdiIcon name="email-fast-outline" className="text-xs" />
                <span>Email</span>
              </a>
              <button
                type="button"
                onClick={() => handleCopy("email", cleanEmail)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 text-[#B8C7D9] hover:text-white border border-white/10 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <MdiIcon
                  name={copiedField === "email" ? "check" : "content-copy"}
                  className="text-xs"
                />
                <span>{copiedField === "email" ? "Copied" : "Copy Email"}</span>
              </button>
            </div>
          )}
        </div>

        {/* Phone Number + Actions */}
        <div className="space-y-1.5">
          <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1">
            <MdiIcon name="phone-outline" className="text-xs text-[#FF5A1F]" />
            Phone / Mobile
          </span>
          <p className="text-xs font-mono font-bold text-white break-all">
            {cleanPhone || <span className="text-slate-400 font-sans font-normal">Not provided</span>}
          </p>
          {cleanPhone && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <a
                href={buildTelHref(cleanPhone)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold transition-colors"
              >
                <MdiIcon name="phone-outgoing-outline" className="text-xs" />
                <span>Call</span>
              </a>
              <button
                type="button"
                onClick={() => handleCopy("phone", cleanPhone)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 text-[#B8C7D9] hover:text-white border border-white/10 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <MdiIcon
                  name={copiedField === "phone" ? "check" : "content-copy"}
                  className="text-xs"
                />
                <span>{copiedField === "phone" ? "Copied" : "Copy Phone"}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
