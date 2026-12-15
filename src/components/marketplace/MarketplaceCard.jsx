"use client";

import React, { useState, useRef, useEffect } from "react";
import {
  Bookmark,
  MapPin,
  Languages,
  CheckCircle2,
  ArrowRight,
  Clock,
  ShoppingBag,
  Check,
  Loader2,
} from "lucide-react";
import { useBag } from "@/context/BagContext";
import { formatIndianCurrency } from "@/data/marketplaceListings";

export default function MarketplaceCard({
  listing,
  showSponsoredBadge = false,
  onOpenDetail,
  onOpenEnquire,
}) {
  const { addToBag, removeFromBag, isInBag } = useBag();
  const [coverFailed, setCoverFailed] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [cartStatus, setCartStatus] = useState("idle"); // idle | loading | added | error
  const [cartError, setCartError] = useState("");
  const feedbackTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const hasApprovedRates = listing.rateCardStatus === "available" && listing.startingSpend > 0;
  const rateCardItems = Array.isArray(listing.rateCardItems) ? listing.rateCardItems : [];
  const hasMultipleVariants = rateCardItems.length > 1;
  const defaultSpecs =
    rateCardItems[0]?.option || listing.primaryOption || listing.formats?.[0] || "";
  const isVariantInCart = hasMultipleVariants
    ? isInBag(listing.id)
    : isInBag(listing.id, defaultSpecs);
  const isShortlisted = isInBag(listing.id);

  const locationDisplay =
    listing.location?.display ||
    [listing.location?.city, listing.location?.region].filter(Boolean).join(" - ") ||
    "National";

  const languagesText =
    listing.languages?.length > 2
      ? `${listing.languages.slice(0, 2).join(", ")} +${listing.languages.length - 2}`
      : (listing.languages || ["English"]).join(", ");

  const formatSummary = `${languagesText} • ${listing.primaryOption || listing.formats?.[0] || "Standard"}`;

  const buildCartPayload = () => ({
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
    specs: defaultSpecs || "Standard Placement",
    frequency: listing.subtitle || "Standard",
    languages: listing.languages || [],
  });

  const handleBookmarkClick = (e) => {
    e.stopPropagation();
    if (isShortlisted) {
      removeFromBag(listing.id);
    } else {
      addToBag(buildCartPayload());
    }
  };

  const handleAddToCartClick = async (e) => {
    e.stopPropagation();
    if (cartStatus === "loading") return;

    // Require explicit specification selection when multiple rate-card options exist
    if (hasMultipleVariants) {
      onOpenDetail(listing);
      return;
    }

    if (isVariantInCart) {
      setCartStatus("added");
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = setTimeout(() => setCartStatus("idle"), 1800);
      return;
    }

    setCartError("");
    setCartStatus("loading");
    const res = await addToBag(buildCartPayload());
    if (res?.success) {
      setCartStatus("added");
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = setTimeout(() => setCartStatus("idle"), 1800);
    } else {
      setCartError(res?.error || "Unable to add to cart.");
      setCartStatus("error");
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = setTimeout(() => {
        setCartStatus("idle");
        setCartError("");
      }, 3000);
    }
  };

  const primaryCtaLabel = hasApprovedRates
    ? "View rate card"
    : listing.rateCardStatus === "pending_review"
    ? "View Details"
    : "Request rate card";

  return (
    <article
      onClick={() => onOpenDetail(listing)}
      className="group bg-[#101828] hover:bg-[#13233C] rounded-xl border border-white/[0.08] hover:border-[#FF5A1F]/60 shadow-[0_6px_24px_rgba(0,0,0,0.3)] hover:shadow-[0_12px_32px_rgba(0,0,0,0.45)] transition-all duration-200 flex flex-col justify-between overflow-hidden text-left cursor-pointer"
    >
      <div>
        {/* 1. MEDIA VISUAL HEADER (h-40) */}
        <div className="relative h-40 w-full bg-[#0B1E3B] overflow-hidden border-b border-white/[0.08]">
          {!coverFailed && listing.coverImage ? (
            <img
              src={listing.coverImage}
              alt={listing.title}
              loading="lazy"
              onError={() => setCoverFailed(true)}
              className="w-full h-full object-cover object-center group-hover:scale-[1.03] transition-transform duration-300"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-[#13233C] via-[#0B1E3B] to-[#101828] flex items-center justify-center">
              <span className="text-2xl font-display font-black tracking-widest text-white/15 uppercase">
                {listing.categoryLabel}
              </span>
            </div>
          )}

          {/* Subtle bottom gradient for clean badge contrast */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#101828]/85 via-transparent to-black/30 pointer-events-none" />

          {/* Top-left stacked pill badges */}
          <div className="absolute top-3 left-3 flex flex-col items-start gap-1.5 z-10 max-w-[75%]">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#0B1E3B]/85 backdrop-blur-xs border border-white/15 text-[10px] font-mono font-bold uppercase tracking-wider text-white truncate max-w-full">
              {listing.badgeTag || listing.categoryLabel}
            </span>

            {showSponsoredBadge ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#FF5A1F] text-white text-[10px] font-mono font-extrabold uppercase tracking-wider shadow-sm">
                SPONSORED
              </span>
            ) : listing.isFeatured ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#FF5A1F] text-white text-[10px] font-mono font-extrabold uppercase tracking-wider shadow-sm">
                FEATURED
              </span>
            ) : null}
          </div>

          {/* Top-right Shortlist Bookmark Icon Button */}
          <button
            type="button"
            onClick={handleBookmarkClick}
            aria-label={isShortlisted ? "Remove from shortlist" : "Save to shortlist"}
            title={isShortlisted ? "Saved in Shortlist" : "Save to Shortlist"}
            className={`absolute top-3 right-3 z-10 w-8 h-8 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
              isShortlisted
                ? "bg-[#FF5A1F] border-[#FF5A1F] text-white shadow-md"
                : "bg-[#0B1E3B]/80 backdrop-blur-xs border-white/15 text-[#A5B5CD] hover:text-white hover:border-[#FF5A1F]"
            }`}
          >
            <Bookmark className={`w-3.5 h-3.5 ${isShortlisted ? "fill-current" : ""}`} />
          </button>
        </div>

        {/* CARD BODY */}
        <div className="p-4 space-y-3.5">
          {/* 2. TITLE & PUBLISHER ROW */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white font-display leading-snug line-clamp-1 group-hover:text-[#FF5A1F] transition-colors">
                {listing.title}
              </h3>
              <p className="text-xs text-[#A5B5CD] truncate mt-0.5">
                {listing.subtitle}
                {listing.publisher ? ` • ${listing.publisher}` : ""}
              </p>
            </div>

            {/* Small Publisher / Brand Logo Thumbnail */}
            <div className="w-9 h-9 rounded-lg bg-[#0B1E3B] border border-white/[0.08] overflow-hidden shrink-0 flex items-center justify-center">
              {!logoFailed && listing.logo ? (
                <img
                  src={listing.logo}
                  alt={listing.publisher || listing.title}
                  onError={() => setLogoFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-[11px] font-mono font-bold text-[#FF5A1F]">
                  {listing.logoInitials || listing.title.slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>
          </div>

          {/* 3. METRICS SPLIT BOX */}
          <div className="grid grid-cols-2 gap-2 bg-[#0B1E3B]/80 border border-white/[0.06] rounded-md p-2.5">
            <div className="min-w-0 pr-2 border-r border-white/[0.08]">
              <p className="text-[9px] font-mono font-semibold uppercase tracking-wider text-[#677E9E] truncate">
                {listing.audienceMetricLabel}
              </p>
              <p className="text-xs font-bold text-white tabular-nums truncate mt-0.5">
                {listing.audienceMetricValue}
              </p>
            </div>

            <div className="min-w-0 pl-1">
              <p className="text-[9px] font-mono font-semibold uppercase tracking-wider text-[#677E9E] truncate">
                {hasApprovedRates ? "STARTING SPEND" : "RATE CARD"}
              </p>
              <p
                className={`text-xs font-bold tabular-nums truncate mt-0.5 ${
                  hasApprovedRates ? "text-[#2BD67B]" : "text-[#A5B5CD]"
                }`}
              >
                {hasApprovedRates
                  ? formatIndianCurrency(listing.startingSpend)
                  : "RATES ON REQUEST"}
              </p>
            </div>
          </div>

          {/* 4. METADATA ROWS */}
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center gap-2 text-[#A5B5CD]">
              <MapPin className="w-3.5 h-3.5 text-[#FF5A1F] shrink-0" />
              <span className="truncate">
                <strong className="text-white/80 font-medium">Location:</strong>{" "}
                {locationDisplay}
              </span>
            </div>

            <div className="flex items-center gap-2 text-[#A5B5CD]">
              <Languages className="w-3.5 h-3.5 text-[#677E9E] shrink-0" />
              <span className="truncate">
                <strong className="text-white/80 font-medium">Languages / Format:</strong>{" "}
                {formatSummary}
              </span>
            </div>

            <div className="flex items-center gap-1.5 pt-0.5 text-[11px] text-[#677E9E]">
              {listing.isVerified ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#2BD67B] shrink-0" />
                  <span className="text-[#2BD67B] font-medium">Verified</span>
                  <span>•</span>
                </>
              ) : (
                <Clock className="w-3 h-3 text-[#677E9E] shrink-0" />
              )}
              <span>{listing.updatedLabel || "Recently updated"}</span>
            </div>
          </div>
        </div>
      </div>

      {/* 5. ACTION FOOTER */}
      <div className="px-4 pb-4 pt-1 space-y-1.5">
        <div className="flex items-center gap-2">
          {hasApprovedRates ? (
            <button
              type="button"
              onClick={handleAddToCartClick}
              disabled={cartStatus === "loading"}
              aria-label={
                hasMultipleVariants
                  ? `Add ${listing.title} to Cart (choose specification)`
                  : isVariantInCart
                  ? `${listing.title} is in cart`
                  : `Add ${listing.title} to Cart`
              }
              className={`flex-[1.2] py-2 px-2.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] disabled:opacity-60 disabled:cursor-not-allowed ${
                cartStatus === "error"
                  ? "bg-rose-950/60 border-rose-500/50 text-rose-300"
                  : cartStatus === "added" || (!hasMultipleVariants && isVariantInCart)
                  ? "bg-emerald-950/60 border-emerald-500/50 text-emerald-300"
                  : "bg-[#13233C] hover:bg-[#192F52] border-[#FF5A1F]/40 hover:border-[#FF5A1F] text-white"
              }`}
            >
              {cartStatus === "loading" ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate">Adding...</span>
                </>
              ) : cartStatus === "added" ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Added to Cart</span>
                </>
              ) : !hasMultipleVariants && isVariantInCart ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">In Cart</span>
                </>
              ) : (
                <>
                  <ShoppingBag className="w-3.5 h-3.5 text-[#FF5A1F] shrink-0" />
                  <span className="truncate">Add to Cart</span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenEnquire(listing);
              }}
              className="flex-1 py-2 px-3 rounded-lg bg-[#13233C] hover:bg-[#192F52] border border-white/[0.1] text-xs font-semibold text-white transition-colors cursor-pointer text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F]"
            >
              Enquire
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenDetail(listing);
            }}
            className="flex-[1.2] py-2 px-3 rounded-lg bg-[#FF5A1F] hover:bg-[#E64E15] text-xs font-bold text-white transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <span className="truncate">{primaryCtaLabel}</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
          </button>
        </div>

        {cartStatus === "error" && cartError && (
          <p role="alert" className="text-[11px] text-rose-300 font-medium truncate">
            {cartError}
          </p>
        )}
      </div>
    </article>
  );
}
