"use client";

import React, { useState } from "react";
import MdiIcon from "@/components/MdiIcon";
import AdminContactBlock from "@/components/admin/AdminContactBlock";

export default function VendorSubmissionDetailModal({
  vendor,
  onClose,
  onAccept,
  onResend,
  onDecline,
  onStatusChange,
  onDelete,
  onJumpToListing,
  busy = false,
  getStatusBadge,
}) {
  const [declineReason, setDeclineReason] = useState(vendor?.decision_reason || "");
  const [notesInput, setNotesInput] = useState(vendor?.notes || "");
  const [showDeclineForm, setShowDeclineForm] = useState(false);

  if (!vendor) return null;

  const status = String(vendor.status || "New");
  const decision = String(vendor.decision || "").toLowerCase();
  const onboardingStatus = String(vendor.onboarding_status || "not_started").toLowerCase();
  const isAccepted =
    decision === "accepted" ||
    ["Accepted", "Onboarding Sent", "Listing Submitted", "Approved"].includes(status);
  const isDeclined = decision === "declined" || ["Declined", "Rejected"].includes(status);
  const hasSubmittedListing =
    Boolean(vendor.completed_listing_id) ||
    ["Listing Submitted", "Approved"].includes(status) ||
    ["submitted", "under_review", "approved"].includes(onboardingStatus);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B1E3B]/85 backdrop-blur-md animate-fade-in no-print">
      <div className="fixed inset-0" onClick={onClose} />

      <div className="relative w-full max-w-2xl bg-[#0F2445] rounded-2xl border border-[var(--border-default)] shadow-2xl p-6 md:p-8 space-y-5 z-10 text-left max-h-[92vh] overflow-y-auto">
        <div className="flex justify-between items-start border-b border-[var(--border-default)] pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[var(--action-primary)]">
                SUBMISSION ID: {vendor.id}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase ${getStatusBadge(
                  vendor.status
                )}`}
              >
                {vendor.status || "New"}
              </span>
              {vendor.email_delivery_status && vendor.email_delivery_status !== "not_sent" && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase ${
                    vendor.email_delivery_status === "sent"
                      ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                      : "bg-red-500/15 text-red-300 border border-red-500/30"
                  }`}
                >
                  Email: {vendor.email_delivery_status}
                </span>
              )}
            </div>
            <h3 className="text-xl font-bold text-white font-display mt-1">{vendor.name}</h3>
            <p className="text-xs text-slate-400">{vendor.business_name}</p>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <MdiIcon name="close" className="text-xl" />
          </button>
        </div>

        {/* Direct Contact Details & Actions */}
        <AdminContactBlock
          name={vendor.name}
          email={vendor.email}
          phone={vendor.phone}
          company={vendor.business_name}
          companyLabel="Business / Brand Name"
        />

        {/* Details Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
          <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-[var(--border-default)] space-y-1">
            <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block">
              Media Category / Type
            </span>
            <p className="text-sm font-bold text-[var(--action-primary)]">
              {vendor.media_category || vendor.media_type || "OOH"}
              {vendor.media_category && vendor.media_type && vendor.media_category !== vendor.media_type
                ? ` (${vendor.media_type})`
                : ""}
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-[var(--border-default)] space-y-1">
            <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block">
              Location
            </span>
            <p className="text-xs font-semibold text-slate-200">{vendor.location || "Not specified"}</p>
          </div>

          <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-[var(--border-default)] space-y-1 md:col-span-2">
            <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block">
              Submitted Date
            </span>
            <p className="font-mono text-xs text-slate-300">
              {vendor.created_at
                ? new Date(vendor.created_at).toLocaleString("en-US", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })
                : "—"}
            </p>
          </div>
        </div>

        {/* Onboarding & Email Delivery Status */}
        <div className="p-4 rounded-xl bg-[#0B1E3B]/80 border border-[var(--border-default)] space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">
              Onboarding Progress
            </span>
            <span className="font-mono text-[11px] text-white uppercase">
              {vendor.onboarding_status || "not_started"}
            </span>
          </div>

          {vendor.email_delivery_status === "failed" && vendor.email_delivery_error && (
            <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 text-[11px]">
              <strong>Email failure:</strong> {vendor.email_delivery_error}
            </div>
          )}

          {vendor.latest_onboarding && (
            <div className="text-[11px] text-slate-300 font-mono space-y-0.5">
              <p>
                Token Expires:{" "}
                {vendor.latest_onboarding.expires_at
                  ? new Date(vendor.latest_onboarding.expires_at).toLocaleString()
                  : "—"}
              </p>
              {vendor.latest_onboarding.used_at && (
                <p className="text-emerald-300">
                  Submitted On: {new Date(vendor.latest_onboarding.used_at).toLocaleString()}
                </p>
              )}
            </div>
          )}

          {vendor.completed_listing_id && (
            <div className="pt-1 flex items-center justify-between">
              <span className="text-emerald-300 font-semibold">
                Completed Listing ID: <code className="font-mono">{vendor.completed_listing_id}</code>
              </span>
              {onJumpToListing && (
                <button
                  type="button"
                  onClick={() => onJumpToListing(vendor.completed_listing_id)}
                  className="px-3 py-1 rounded-lg bg-[#FF5A1F] text-[#0B1E3B] text-[11px] font-black cursor-pointer"
                >
                  Review Completed Listing &rarr;
                </button>
              )}
            </div>
          )}
        </div>

        {/* Notes & Decision Controls */}
        <div className="space-y-3">
          <label className="block text-[10px] uppercase font-bold text-[var(--text-secondary)]">
            Admin Notes
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
              placeholder="Internal review notes..."
              className="flex-1 h-9 px-3 rounded-lg bg-[#101828] border border-white/15 text-xs text-white"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => onStatusChange(vendor.id, null, notesInput)}
              className="px-3.5 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
            >
              Save Note
            </button>
          </div>
        </div>

        {/* Accept / Decline Workflow Actions */}
        <div className="p-4 rounded-xl bg-[#0B1E3B]/90 border border-[var(--border-default)] space-y-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
            Vendor Onboarding Decision
          </p>

          {showDeclineForm ? (
            <div className="space-y-2.5">
              <textarea
                rows={2}
                value={declineReason}
                onChange={(e) => setDeclineReason(e.target.value)}
                placeholder="Optional reason for declining (included in audit log & notification email if configured)..."
                className="w-full p-2.5 rounded-lg bg-[#101828] border border-red-500/30 text-xs text-white"
              />
              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setShowDeclineForm(false)}
                  className="px-3 py-1.5 rounded-lg border border-white/15 text-xs font-semibold text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDecline(vendor.id, declineReason)}
                  className="px-4 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-xs font-bold text-white cursor-pointer"
                >
                  {busy ? "Processing..." : "Confirm Decline Vendor"}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2.5">
              {!isAccepted && !isDeclined && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAccept(vendor.id, notesInput)}
                  className="px-4 py-2 rounded-lg bg-[#FF5A1F] hover:bg-[#e44d17] text-[#0B1E3B] text-xs font-black cursor-pointer"
                >
                  {busy ? "Sending..." : "Accept & Send Onboarding Email"}
                </button>
              )}

              {isAccepted && !hasSubmittedListing && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onResend(vendor.id, notesInput)}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                >
                  {busy ? "Resending..." : "Resend Onboarding Invite"}
                </button>
              )}

              {!isDeclined && !hasSubmittedListing && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowDeclineForm(true)}
                  className="px-4 py-2 rounded-lg border border-red-500/40 text-red-400 hover:bg-red-500/10 text-xs font-bold cursor-pointer"
                >
                  Decline Application
                </button>
              )}

              {isDeclined && (
                <span className="text-xs text-red-300 font-semibold">
                  Application Declined{vendor.decision_reason ? `: ${vendor.decision_reason}` : "."}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Manual Status Override */}
        <div className="pt-2 border-t border-[var(--border-default)] space-y-2">
          <label className="block text-[10px] uppercase font-bold text-[var(--text-secondary)]">
            Update Review Stage
          </label>
          <div className="flex flex-wrap gap-2">
            {["New", "Contacted", "In Review", "Archived"].map((st) => (
              <button
                type="button"
                key={st}
                disabled={busy}
                onClick={() => onStatusChange(vendor.id, st)}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  vendor.status === st
                    ? "bg-[var(--action-primary)] text-[#0B1E3B]"
                    : "border border-[var(--border-default)] bg-[#0B1E3B] text-slate-300 hover:text-white"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <div className="flex justify-between items-center pt-2">
          <button
            type="button"
            onClick={() => onDelete(vendor.id)}
            className="text-xs text-red-400 hover:underline font-bold flex items-center gap-1 cursor-pointer"
          >
            <MdiIcon name="trash-can-outline" /> Remove Submission
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
