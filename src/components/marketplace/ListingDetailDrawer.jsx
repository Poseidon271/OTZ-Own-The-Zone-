"use client";

import React, { useEffect, useState, useRef } from "react";
import {
  X,
  ChevronRight,
  Bookmark,
  CheckCircle2,
  MapPin,
  Languages,
  Users2,
  Send,
  ShieldCheck,
  Clock,
  AlertCircle,
  FileCheck2,
  Sparkles,
  ShoppingBag,
  Check,
  Loader2,
} from "lucide-react";
import { useBag } from "@/context/BagContext";
import { formatIndianCurrency } from "@/data/marketplaceListings";

export default function ListingDetailDrawer({
  listing,
  isOpen,
  onClose,
  onOpenEnquire,
}) {
  const { addToBag, removeFromBag, isInBag } = useBag();
  const [addingSpec, setAddingSpec] = useState(null);
  const [addedSpec, setAddedSpec] = useState(null);
  const [specError, setSpecError] = useState({ spec: null, message: "" });
  const feedbackTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape" && isOpen) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !listing) return null;

  const isShortlisted = isInBag(listing.id);
  const hasApprovedRates =
    listing.rateCardStatus === "available" &&
    Array.isArray(listing.rateCardItems) &&
    listing.rateCardItems.length > 0;

  const locationDisplay =
    listing.location?.display ||
    [listing.location?.city, listing.location?.state, listing.location?.region]
      .filter(Boolean)
      .join(", ");

  const handleAddVariantToCart = async (rate) => {
    const specKey = rate?.option || listing.primaryOption || listing.formats?.[0] || "Standard Placement";
    if (addingSpec === specKey) return;

    if (isInBag(listing.id, specKey)) {
      setAddedSpec(specKey);
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = setTimeout(() => setAddedSpec(null), 1800);
      return;
    }

    setSpecError({ spec: null, message: "" });
    setAddingSpec(specKey);
    const res = await addToBag({
      id: listing.id,
      name: listing.title,
      title: `${listing.title} (${listing.categoryLabel})`,
      price: Number(rate?.price ?? listing.startingSpend ?? 0),
      dailyRate: Number(rate?.price ?? listing.startingSpend ?? 0),
      duration: 1,
      reach: rate?.estimatedReach || `${listing.audienceMetricValue} (${listing.audienceMetricLabel})`,
      location: locationDisplay,
      image: listing.coverImage || "",
      logo: listing.logo || "",
      category: listing.categoryLabel,
      subCategory: specKey,
      mediaType: listing.categoryLabel,
      channelDomain: listing.categoryLabel,
      specs: specKey,
      frequency: listing.subtitle || "Standard",
      languages: listing.languages || [],
    });
    setAddingSpec(null);

    if (res?.success) {
      setAddedSpec(specKey);
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = setTimeout(() => setAddedSpec(null), 1800);
    } else {
      setSpecError({ spec: specKey, message: res?.error || "Unable to add variant to cart." });
    }
  };

  const handleToggleShortlist = () => {
    if (isShortlisted) {
      removeFromBag(listing.id);
    } else {
      addToBag({
        id: listing.id,
        name: listing.title,
        title: `${listing.title} (${listing.categoryLabel})`,
        price: hasApprovedRates ? listing.startingSpend : 0,
        dailyRate: hasApprovedRates ? listing.startingSpend : 0,
        duration: 1,
        reach: `${listing.audienceMetricValue} (${listing.audienceMetricLabel})`,
        location: locationDisplay,
        image: listing.coverImage || "",
        logo: listing.logo || "",
        category: listing.categoryLabel,
        subCategory: listing.primaryOption || listing.categoryLabel,
        mediaType: listing.categoryLabel,
        channelDomain: listing.categoryLabel,
        specs: listing.primaryOption || listing.formats?.[0] || "Standard Placement",
        frequency: listing.subtitle || "Standard",
        languages: listing.languages || [],
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex justify-end bg-black/75 backdrop-blur-xs text-left"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={listing.title}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-2xl h-full bg-[#0B1E3B] border-l border-white/[0.1] shadow-[0_0_60px_rgba(0,0,0,0.7)] flex flex-col overflow-hidden"
      >
        {/* Sticky Drawer Header */}
        <div className="px-5 sm:px-6 py-4 bg-[#101828] border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
          {/* Category Breadcrumb Path */}
          <nav aria-label="Breadcrumb" className="min-w-0">
            <ol className="flex items-center gap-1.5 text-xs text-[#A5B5CD] truncate">
              <li>Marketplace</li>
              <ChevronRight className="w-3.5 h-3.5 text-[#677E9E] shrink-0" />
              <li className="text-white font-medium">{listing.categoryLabel}</li>
              {listing.primaryOption && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-[#677E9E] shrink-0" />
                  <li className="text-[#FF5A1F] font-semibold truncate">
                    {listing.primaryOption}
                  </li>
                </>
              )}
            </ol>
          </nav>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close detail drawer"
            className="w-8 h-8 rounded-lg bg-[#13233C] border border-white/[0.1] text-[#A5B5CD] hover:text-white flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {/* Cover Visual & Identity */}
          <div className="rounded-xl overflow-hidden border border-white/[0.08] bg-[#101828]">
            <div className="relative h-48 w-full bg-[#13233C]">
              {listing.coverImage && (
                <img
                  src={listing.coverImage}
                  alt={listing.title}
                  className="w-full h-full object-cover"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#101828] via-[#101828]/30 to-transparent" />
              <div className="absolute bottom-4 left-4 right-4 flex items-end justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2 mb-1.5">
                    <span className="px-2.5 py-0.5 rounded-full bg-[#0B1E3B]/90 border border-white/15 text-[10px] font-mono font-bold uppercase tracking-wider text-white">
                      {listing.badgeTag || listing.categoryLabel}
                    </span>
                    {listing.isVerified && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#2BD67B]/15 border border-[#2BD67B]/30 text-[#2BD67B] text-[10px] font-mono font-bold uppercase">
                        <CheckCircle2 className="w-3 h-3" /> Verified Owner
                      </span>
                    )}
                  </div>
                  <h2 className="text-xl sm:text-2xl font-bold font-display text-white">
                    {listing.title}
                  </h2>
                  <p className="text-xs text-[#A5B5CD] mt-0.5">
                    {listing.subtitle} • {listing.publisher}
                  </p>
                </div>
              </div>
            </div>

            {/* Key Stats Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-4 border-t border-white/[0.08] bg-[#101828]">
              <div>
                <p className="text-[10px] font-mono uppercase tracking-wider text-[#677E9E]">
                  {listing.audienceMetricLabel}
                </p>
                <p className="text-sm font-bold text-white tabular-nums mt-0.5">
                  {listing.audienceMetricValue}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-mono uppercase tracking-wider text-[#677E9E]">
                  {hasApprovedRates ? "STARTING SPEND" : "PRICING STATUS"}
                </p>
                <p
                  className={`text-sm font-bold tabular-nums mt-0.5 ${
                    hasApprovedRates ? "text-[#2BD67B]" : "text-[#A5B5CD]"
                  }`}
                >
                  {hasApprovedRates
                    ? formatIndianCurrency(listing.startingSpend)
                    : "On Request"}
                </p>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <p className="text-[10px] font-mono uppercase tracking-wider text-[#677E9E]">
                  INVENTORY STATUS
                </p>
                <p className="text-sm font-semibold text-white mt-0.5">
                  {listing.updatedLabel || "Active"}
                </p>
              </div>
            </div>
          </div>

          {/* Media Overview & Specs */}
          <div className="bg-[#101828] border border-white/[0.08] rounded-xl p-5 space-y-4">
            <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-[#FF5A1F]">
              Media Overview &amp; Specifications
            </h3>
            <p className="text-sm text-[#A5B5CD] leading-relaxed">
              {listing.description}
            </p>
            {listing.specsSummary && (
              <div className="p-3 rounded-lg bg-[#0B1E3B]/80 border border-white/[0.06] text-xs text-white/90">
                <strong className="text-[#FF5A1F] font-semibold">Technical Specs:</strong>{" "}
                {listing.specsSummary}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs">
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-[#FF5A1F] shrink-0 mt-0.5" />
                <div>
                  <p className="text-[#677E9E] font-medium">Coverage &amp; Location</p>
                  <p className="text-white font-semibold mt-0.5">{locationDisplay}</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Languages className="w-4 h-4 text-[#FF5A1F] shrink-0 mt-0.5" />
                <div>
                  <p className="text-[#677E9E] font-medium">Languages</p>
                  <p className="text-white font-semibold mt-0.5">
                    {(listing.languages || []).join(", ")}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5 sm:col-span-2">
                <Users2 className="w-4 h-4 text-[#FF5A1F] shrink-0 mt-0.5" />
                <div>
                  <p className="text-[#677E9E] font-medium">Target Audience Groups</p>
                  <div className="flex flex-wrap gap-1.5 mt-1">
                    {(listing.targetGroups || []).map((tg) => (
                      <span
                        key={tg}
                        className="px-2 py-0.5 rounded bg-[#13233C] border border-white/[0.08] text-[11px] text-[#A5B5CD]"
                      >
                        {tg}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Available Formats */}
            <div>
              <p className="text-[11px] font-mono uppercase tracking-wider text-[#677E9E] mb-2">
                Available Options &amp; Formats
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(listing.categoryOptions || listing.formats || []).map((opt) => (
                  <span
                    key={opt}
                    className="px-2.5 py-1 rounded-md bg-[#0B1E3B] border border-white/[0.08] text-xs text-white/90"
                  >
                    {opt}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* RATE CARD PANEL (Respecting all 4 PRD States) */}
          <div className="bg-[#101828] border border-white/[0.08] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-[#FF5A1F]" />
                <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-white">
                  Rate Card &amp; Placement Options
                </h3>
              </div>

              {listing.rateCardStatus === "available" && (
                <span className="px-2 py-0.5 rounded-full bg-[#2BD67B]/15 border border-[#2BD67B]/30 text-[#2BD67B] text-[10px] font-mono font-bold uppercase">
                  Approved Rates
                </span>
              )}
              {listing.rateCardStatus === "on_request" && (
                <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[#A5B5CD] text-[10px] font-mono font-bold uppercase">
                  Rates on Request
                </span>
              )}
              {listing.rateCardStatus === "pending_review" && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-mono font-bold uppercase">
                  Pending Review
                </span>
              )}
              {listing.rateCardStatus === "expired" && (
                <span className="px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[10px] font-mono font-bold uppercase">
                  Renewal Pending
                </span>
              )}
            </div>

            {hasApprovedRates ? (
              <div className="space-y-2.5">
                {listing.rateCardItems.map((rate, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 rounded-lg bg-[#0B1E3B]/80 border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-sm font-bold text-white">{rate.option}</p>
                      <p className="text-xs text-[#A5B5CD]">{rate.specs}</p>
                      <p className="text-[11px] font-mono text-[#677E9E]">
                        Est. Reach: {rate.estimatedReach}
                      </p>
                    </div>
                    <div className="flex items-center sm:flex-col sm:items-end justify-between gap-2 shrink-0">
                      <div className="text-right">
                        <p className="text-base font-bold text-[#2BD67B] tabular-nums">
                          {formatIndianCurrency(rate.price)}
                        </p>
                        <p className="text-[10px] text-[#677E9E]">{rate.unit}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleAddVariantToCart(rate)}
                          disabled={addingSpec === rate.option}
                          aria-label={`Add ${listing.title} (${rate.option}) to Cart`}
                          className={`px-3 py-1.5 rounded-md border text-[11px] font-bold transition-colors cursor-pointer inline-flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] disabled:opacity-60 disabled:cursor-not-allowed ${
                            specError.spec === rate.option
                              ? "bg-rose-950/60 border-rose-500/50 text-rose-300"
                              : addedSpec === rate.option || isInBag(listing.id, rate.option)
                              ? "bg-emerald-950/60 border-emerald-500/50 text-emerald-300"
                              : "bg-[#FF5A1F] hover:bg-[#E64E15] border-[#FF5A1F] text-white"
                          }`}
                        >
                          {addingSpec === rate.option ? (
                            <>
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>Adding...</span>
                            </>
                          ) : addedSpec === rate.option ? (
                            <>
                              <Check className="w-3 h-3" />
                              <span>Added to Cart</span>
                            </>
                          ) : isInBag(listing.id, rate.option) ? (
                            <>
                              <Check className="w-3 h-3" />
                              <span>In Cart</span>
                            </>
                          ) : (
                            <>
                              <ShoppingBag className="w-3 h-3" />
                              <span>Add to Cart</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenEnquire(listing, rate)}
                          className="px-3 py-1.5 rounded-md bg-[#13233C] hover:bg-[#192F52] border border-white/[0.1] hover:border-[#FF5A1F]/60 text-[11px] font-semibold text-white transition-colors cursor-pointer"
                        >
                          Enquire
                        </button>
                      </div>
                      {specError.spec === rate.option && specError.message && (
                        <p role="alert" className="text-[10px] text-rose-300 font-medium">
                          {specError.message}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
                {listing.rateCardUpdatedAt && (
                  <p className="text-[11px] text-[#677E9E] flex items-center gap-1.5 pt-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#2BD67B]" />
                    Verified rate card last audited on {listing.rateCardUpdatedAt}. Final agency discounts apply upon campaign brief.
                  </p>
                )}
              </div>
            ) : listing.rateCardStatus === "pending_review" ? (
              <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/25 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-white">
                      Rate card under OTZ Ops verification
                    </p>
                    <p className="text-xs text-[#A5B5CD] leading-relaxed">
                      The media owner has submitted an updated rate card for this inventory. While verification is in progress, request a live quote directly from our buying desk.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenEnquire(listing, { option: listing.primaryOption, isRateCardRequest: true })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF5A1F] hover:bg-[#E64E15] text-xs font-bold text-white transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Request Verified Quote</span>
                </button>
              </div>
            ) : listing.rateCardStatus === "expired" ? (
              <div className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/25 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-white">
                      Seasonal rate card expired — live spot rates required
                    </p>
                    <p className="text-xs text-[#A5B5CD] leading-relaxed">
                      Previous cycle pricing has expired and is hidden to prevent outdated quotes. Request current slot availability and fresh negotiated rates.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenEnquire(listing, { option: listing.primaryOption, isRateCardRequest: true })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF5A1F] hover:bg-[#E64E15] text-xs font-bold text-white transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Request Updated Rate Card</span>
                </button>
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-[#0B1E3B]/80 border border-white/[0.08] space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <Sparkles className="w-4 h-4 text-[#FF5A1F] shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-white">
                      Custom Rates on Request
                    </p>
                    <p className="text-xs text-[#A5B5CD] leading-relaxed">
                      Pricing for this inventory depends on campaign duration, market cluster, and creative specs. Submit a quick brief to receive an official OTZ rate card within 2 hours.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenEnquire(listing, { option: listing.primaryOption, isRateCardRequest: true })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF5A1F] hover:bg-[#E64E15] text-xs font-bold text-white transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Request Rate Card</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Drawer Footer */}
        <div className="px-5 sm:px-6 py-4 bg-[#101828] border-t border-white/[0.08] flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleToggleShortlist}
            className={`flex-1 py-2.5 px-4 rounded-lg border text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              isShortlisted
                ? "bg-[#2BD67B]/15 border-[#2BD67B]/40 text-[#2BD67B]"
                : "bg-[#13233C] hover:bg-[#192F52] border-white/[0.12] text-white"
            }`}
          >
            <Bookmark className={`w-4 h-4 ${isShortlisted ? "fill-current" : ""}`} />
            <span>{isShortlisted ? "Saved in Shortlist" : "Add to Shortlist"}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenEnquire(listing)}
            className="flex-[1.3] py-2.5 px-4 rounded-lg bg-[#FF5A1F] hover:bg-[#E64E15] text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-md"
          >
            <Send className="w-4 h-4" />
            <span>Enquire about this inventory</span>
          </button>
        </div>
      </div>
    </div>
  );
}
