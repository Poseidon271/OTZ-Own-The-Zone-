"use client";

import React, { useState, useRef, useEffect } from "react";
import { ShoppingBag, Check, Loader2 } from "lucide-react";
import { useBag } from "@/context/BagContext";

/**
 * Shared, universal Add to Cart button for every OTZ marketplace listing renderer.
 * Never gates visibility on rateCardStatus, startingSpend, minimumSpend, or category.
 */
export default function MarketplaceAddToCartButton({
  itemPayload,
  listingName,
  listingId,
  specs,
  requiresSpecSelection = false,
  onRequestSpecSelection,
  allowRemoveToggle = false,
  className = "",
  variant = "card", // "card" | "compact" | "drawer"
}) {
  const { addToBag, removeFromBag, isInBag } = useBag();
  const [status, setStatus] = useState("idle"); // idle | loading | added | error
  const [errorMsg, setErrorMsg] = useState("");
  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const inCart = requiresSpecSelection
    ? false
    : allowRemoveToggle
    ? isInBag(listingId, specs) || isInBag(listingId)
    : isInBag(listingId, specs);

  const handleClick = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (status === "loading") return;

    if (requiresSpecSelection && typeof onRequestSpecSelection === "function") {
      onRequestSpecSelection();
      return;
    }

    if (inCart) {
      if (allowRemoveToggle) {
        setStatus("loading");
        await removeFromBag(listingId);
        setStatus("idle");
        return;
      }
      setStatus("added");
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setStatus("idle"), 1800);
      return;
    }

    setErrorMsg("");
    setStatus("loading");
    const payload = typeof itemPayload === "function" ? itemPayload() : itemPayload;
    const res = await addToBag(payload);

    if (res?.success) {
      setStatus("added");
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setStatus("idle"), 1800);
    } else {
      setErrorMsg(res?.error || "Unable to add to cart.");
      setStatus("error");
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setStatus("idle");
        setErrorMsg("");
      }, 3000);
    }
  };

  const sizeCls =
    variant === "drawer"
      ? "px-3 py-1.5 rounded-md text-[11px]"
      : variant === "compact"
      ? "py-2 px-2.5 rounded-lg text-xs"
      : "py-2 px-2.5 rounded-lg text-xs";

  const stateCls =
    status === "error"
      ? "bg-rose-950/60 border-rose-500/50 text-rose-300"
      : status === "added" || inCart
      ? "bg-emerald-950/60 border-emerald-500/50 text-emerald-300"
      : variant === "drawer"
      ? "bg-[#FF5A1F] hover:bg-[#E64E15] border-[#FF5A1F] text-white"
      : "bg-[#132A4F] hover:bg-[#192F52] border-[#FF5A1F]/40 hover:border-[#FF5A1F] text-white";

  const ariaLabel = requiresSpecSelection
    ? `Add ${listingName || listingId} to Cart (select placement)`
    : inCart
    ? allowRemoveToggle
      ? `Remove ${listingName || listingId} from Cart`
      : `${listingName || listingId} is in cart`
    : `Add ${listingName || listingId} to Cart`;

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={status === "loading"}
      title={status === "error" ? errorMsg : ariaLabel}
      aria-label={ariaLabel}
      className={`border font-bold transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] disabled:opacity-60 disabled:cursor-not-allowed ${sizeCls} ${stateCls} ${className}`}
    >
      {status === "loading" ? (
        <>
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span className="truncate">Adding...</span>
        </>
      ) : status === "added" ? (
        <>
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Added to Cart</span>
        </>
      ) : inCart ? (
        <>
          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">In Cart</span>
        </>
      ) : (
        <>
          <ShoppingBag
            className={`w-3.5 h-3.5 shrink-0 ${variant === "drawer" ? "text-white" : "text-[#FF5A1F]"}`}
          />
          <span className="truncate">Add to Cart</span>
        </>
      )}
    </button>
  );
}
