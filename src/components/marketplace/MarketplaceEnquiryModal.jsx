"use client";

import React, { useState } from "react";
import { X, CheckCircle, Send, ShieldCheck } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { formatIndianCurrency } from "@/data/marketplaceListings";

export default function MarketplaceEnquiryModal(props) {
  if (!props.isOpen) return null;
  const modalKey = `${props.mode || "listing"}-${props.listing?.id || "none"}-${props.selectedOption?.option || "default"}-${props.selectedOption?.isRateCardRequest ? "rc" : "enq"}`;
  return <MarketplaceEnquiryForm key={modalKey} {...props} />;
}

function MarketplaceEnquiryForm({
  onClose,
  listing = null,
  selectedOption = null,
  mode = "listing", // "listing" | "recommendation"
}) {
  const { user } = useAuth();
  const isRecommendationMode = mode === "recommendation" || !listing;

  const [formData, setFormData] = useState(() => ({
    name: user?.name || "",
    email: user?.email || "",
    phone: user?.phone || "",
    company: user?.company || "",
    adOption:
      selectedOption?.option ||
      listing?.primaryOption ||
      listing?.formats?.[0] ||
      "Multi-Channel Media Plan",
    timeline: "Immediate (This Week)",
    budget: selectedOption?.price
      ? formatIndianCurrency(selectedOption.price)
      : listing?.startingSpend
      ? `${formatIndianCurrency(listing.startingSpend)}+`
      : "₹2,00,000 - ₹5,00,000",
    message: selectedOption?.isRateCardRequest
      ? `Please share the latest verified rate card and slot availability for ${listing?.title || "this inventory"}.`
      : "",
  }));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const handleChange = (e) => {
    setFormData((prev) => ({ ...prev, [e.target.name]: e.target.value }));
    if (errorMessage) setErrorMessage("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      setErrorMessage("Please enter your full name.");
      return;
    }
    if (!formData.email.trim() || !formData.email.includes("@")) {
      setErrorMessage("Please enter a valid work email.");
      return;
    }
    if (!formData.phone.trim()) {
      setErrorMessage("Please provide a phone number.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage("");

    try {
      const payload = {
        type: isRecommendationMode ? "recommendation" : "listing",
        source: "marketplace_unified",
        referenced_listing_id: listing?.id || null,
        listing_title: isRecommendationMode
          ? "Custom Media Recommendation Request"
          : `${listing.title} (${formData.adOption})`,
        name: formData.name.trim(),
        email: formData.email.trim().toLowerCase(),
        phone: formData.phone.trim(),
        company: formData.company.trim() || "Not Specified",
        budget_band: formData.budget,
        timeline: formData.timeline,
        sponsorship_tier: formData.adOption,
        message:
          formData.message.trim() ||
          (isRecommendationMode
            ? `Requesting tailored media plan recommendation. Timeline: ${formData.timeline}, Budget: ${formData.budget}.`
            : `Enquiry for ${listing.title} (${listing.categoryLabel}) - ${formData.adOption}. Timeline: ${formData.timeline}.`),
      };

      const res = await fetch("/api/enquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        setIsSuccess(true);
      } else {
        setErrorMessage("Unable to submit enquiry right now. Please try again.");
      }
    } catch {
      setErrorMessage("Network error while submitting enquiry. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs text-left"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xl rounded-xl bg-[#101828] border border-white/[0.1] p-6 sm:p-7 shadow-[0_24px_60px_rgba(0,0,0,0.65)] max-h-[90vh] overflow-y-auto"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute top-5 right-5 w-8 h-8 rounded-lg bg-[#13233C] text-[#A5B5CD] hover:text-white border border-white/[0.1] flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        {isSuccess ? (
          <div className="py-6 text-center space-y-4">
            <div className="w-14 h-14 rounded-full bg-[#2BD67B]/15 text-[#2BD67B] flex items-center justify-center mx-auto border border-[#2BD67B]/35">
              <CheckCircle className="w-7 h-7" />
            </div>
            <h3 className="text-xl font-bold font-display text-white">
              {selectedOption?.isRateCardRequest
                ? "Rate Card Request Received"
                : "Enquiry Submitted"}
            </h3>
            <p className="text-sm text-[#A5B5CD] max-w-md mx-auto leading-relaxed">
              Thank you, <strong className="text-white">{formData.name}</strong>. Our media buying desk has received your request
              {listing ? (
                <>
                  {" "}for <strong className="text-white">{listing.title}</strong>
                </>
              ) : null}
              . We will respond within 2 business hours with confirmed availability and card rates.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 px-6 py-2.5 rounded-lg bg-[#FF5A1F] hover:bg-[#E64E15] text-white text-xs font-bold transition-colors cursor-pointer"
            >
              Back to Marketplace
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="pr-8">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase tracking-wider bg-[#0B1E3B] text-[#FF5A1F] border border-white/[0.1] mb-2">
                {isRecommendationMode
                  ? "OTZ Concierge Media Plan"
                  : `${listing.categoryLabel} Inventory Enquiry`}
              </span>
              <h3 className="text-xl sm:text-2xl font-bold font-display text-white">
                {isRecommendationMode
                  ? "Request a Media Recommendation"
                  : selectedOption?.isRateCardRequest
                  ? `Request Rate Card — ${listing.title}`
                  : `Enquire: ${listing.title}`}
              </h3>
              <p className="text-xs text-[#A5B5CD] mt-1">
                {isRecommendationMode
                  ? "Share your campaign cities, target audience, and budget to receive a curated cross-channel plan."
                  : `${listing.subtitle} • ${listing.audienceMetricValue} (${listing.audienceMetricLabel})`}
              </p>
            </div>

            {errorMessage && (
              <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs">
                {errorMessage}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#A5B5CD]">Full Name *</label>
                <input
                  type="text"
                  name="name"
                  required
                  value={formData.name}
                  onChange={handleChange}
                  placeholder="e.g. Aarav Mehta"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1E3B] border border-white/[0.1] text-white placeholder-[#677E9E] text-xs focus:border-[#FF5A1F] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#A5B5CD]">Brand / Company</label>
                <input
                  type="text"
                  name="company"
                  value={formData.company}
                  onChange={handleChange}
                  placeholder="e.g. Horizon FinTech"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1E3B] border border-white/[0.1] text-white placeholder-[#677E9E] text-xs focus:border-[#FF5A1F] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#A5B5CD]">Work Email *</label>
                <input
                  type="email"
                  name="email"
                  required
                  value={formData.email}
                  onChange={handleChange}
                  placeholder="name@company.com"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1E3B] border border-white/[0.1] text-white placeholder-[#677E9E] text-xs focus:border-[#FF5A1F] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#A5B5CD]">Phone Number *</label>
                <input
                  type="tel"
                  name="phone"
                  required
                  value={formData.phone}
                  onChange={handleChange}
                  placeholder="+91 98765 43210"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1E3B] border border-white/[0.1] text-white placeholder-[#677E9E] text-xs focus:border-[#FF5A1F] focus:outline-none"
                />
              </div>

              {!isRecommendationMode && (
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-[#A5B5CD]">Preferred Format / Option</label>
                  <select
                    name="adOption"
                    value={formData.adOption}
                    onChange={handleChange}
                    className="w-full px-3 py-2 rounded-lg bg-[#0B1E3B] border border-white/[0.1] text-white text-xs focus:border-[#FF5A1F] focus:outline-none"
                  >
                    {(listing?.formats || listing?.categoryOptions || ["Standard"]).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#A5B5CD]">Target Timeline</label>
                <select
                  name="timeline"
                  value={formData.timeline}
                  onChange={handleChange}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1E3B] border border-white/[0.1] text-white text-xs focus:border-[#FF5A1F] focus:outline-none"
                >
                  <option value="Immediate (This Week)">Immediate (This Week)</option>
                  <option value="Within 2 Weeks">Within 2 Weeks</option>
                  <option value="Next Month">Next Month</option>
                  <option value="Quarterly Campaign">Quarterly Campaign</option>
                </select>
              </div>

              <div className={`space-y-1 ${isRecommendationMode ? "" : "sm:col-span-2"}`}>
                <label className="text-xs font-semibold text-[#A5B5CD]">Estimated Campaign Budget</label>
                <input
                  type="text"
                  name="budget"
                  value={formData.budget}
                  onChange={handleChange}
                  placeholder="e.g. ₹5,00,000"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1E3B] border border-white/[0.1] text-white placeholder-[#677E9E] text-xs focus:border-[#FF5A1F] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-[#A5B5CD]">Campaign Brief / Notes</label>
              <textarea
                name="message"
                rows={3}
                value={formData.message}
                onChange={handleChange}
                placeholder="Share target cities, campaign dates, or specific placement questions..."
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1E3B] border border-white/[0.1] text-white placeholder-[#677E9E] text-xs focus:border-[#FF5A1F] focus:outline-none resize-none"
              />
            </div>

            <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[#677E9E]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#2BD67B]" />
                <span>Direct agency rates • No hidden markups</span>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2.5 rounded-lg bg-[#FF5A1F] hover:bg-[#E64E15] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-md"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isSubmitting ? "Submitting..." : "Send Enquiry"}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
