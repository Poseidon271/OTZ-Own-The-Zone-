"use client";

import React, { useState } from "react";
import { Newspaper } from "lucide-react";

export function getInitials(name) {
  if (!name) return "OTZ";
  const custom = {
    "The Times of India": "TOI",
    "The Hindu": "TH",
    "Hindustan Times": "HT",
    "The Economic Times": "ET",
    "Dainik Jagran": "DJ",
    "Dainik Bhaskar": "DB",
    "Amar Ujala": "AU",
    "Business Standard": "BS",
    "The Indian Express": "IE",
    "Mint": "MINT",
    "Navbharat Times": "NBT",
    "Punjab Kesari": "PK",
    "Rajasthan Patrika": "RP",
    "Malayala Manorama": "MM",
    "Anandabazar Patrika": "ABP",
    "Daily Thanthi (Dina Thanthi)": "DT",
    "Eenadu": "EENADU",
    "Lokmat": "LOKMAT",
    "Gujarat Samachar": "GS",
    "Prajavani": "PV",
    "Deccan Chronicle": "DC",
    "The Telegraph": "TT",
    "The Times of India - Delhi Times": "DELHI TIMES",
    "Hindustan Times - HT Brunch": "HT BRUNCH",
    "The Economic Times - Brand Equity": "BRAND EQUITY",
    "The Hindu - MetroPlus": "METROPLUS",
    "Dainik Bhaskar - Rasrang": "RASRANG",
    "Hindustan": "HINDUSTAN",
    "Sakshi": "SAKSHI",
    "India Today": "INDIA TODAY",
    "Forbes India": "FORBES",
    "Vogue India": "VOGUE",
    "Business Today": "BT",
    "Femina": "FEMINA",
    "Elle India": "ELLE",
    "Outlook India": "OUTLOOK",
    "The Week": "THE WEEK",
    "Reader's Digest India": "RD",
    "GQ India": "GQ",
    "Filmfare": "FILMFARE",
    "Digit": "DIGIT",
    "PCQuest": "PCQ",
    "Indian Journal of Medical Research": "IJMR",
    "Express Healthcare": "EHC",
    "Outlook Traveller": "TRAVELLER",
    "Autocar India": "AUTOCAR",
    "Sportstar": "SPORTSTAR",
    "Competition Success Review (CSR)": "CSR",
    "Education World": "EW",
    "Grihshobha": "GRIHSHOBHA",
    "Vanitha": "VANITHA",
    "Ananda Vikatan": "VIKATAN",
    "Swati Sapari Vara Patrika": "SWATI",
    "Sananda": "SANANDA",
    "Lokprabha": "LOKPRABHA",
    "Chitralekha": "CHITRALEKHA",
    "Taranga": "TARANGA",
    "Jag Bani Magazine": "JAG BANI",
    "Overdrive": "OVERDRIVE",
    "Harper's Bazaar India": "BAZAAR",
    "Travel + Leisure India & South Asia": "T+L",
    "Stardust": "STARDUST",
    "Asian Hospital & Healthcare Management": "AHHM",
    "Financial Express India Best Banks Annual": "FE BANKS",
    "Architecture+Design (A+D)": "A+D",
    "The Hindu Sunday Magazine": "TH SUNDAY",
    "Cosmopolitan India": "COSMO",
    "Fortune India": "FORTUNE",
  };
  if (custom[name]) return custom[name];
  const words = name.replace(/[^a-zA-Z0-9\s]/g, "").split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 4).toUpperCase();
  const filtered = words.filter((w) => !["the", "and", "of", "in", "for"].includes(w.toLowerCase()));
  if (filtered.length >= 2) return filtered.slice(0, 3).map((w) => w[0]).join("").toUpperCase();
  return words.slice(0, 3).map((w) => w[0]).join("").toUpperCase();
}

/**
 * PublicationImage
 * High-performance, fallback-protected publication image component.
 * Ensures zero broken image icons, prevents layout shifts, and renders
 * an authentic OTZ Midnight Zone branded fallback when an asset is missing or fails.
 */
export default function PublicationImage({
  src,
  alt,
  className = "",
  publicationName = "",
  category = "",
  type = "cover", // "cover" | "logo"
  priority = false,
  loading = "lazy",
}) {
  const [failedSrc, setFailedSrc] = useState(null);
  const [loadedSrc, setLoadedSrc] = useState(null);

  const hasError = !src || failedSrc === src;
  const isLoaded = loadedSrc === src;

  const initials = getInitials(publicationName || alt);
  const isLogo = type === "logo";

  // If there's an error or no valid src provided, render the OTZ Midnight Zone styled fallback
  if (hasError) {
    if (isLogo) {
      return (
        <div
          className={`w-full h-full bg-[#132A4F] border border-[#1E375C] rounded-md flex flex-col items-center justify-center p-0.5 select-none ${className}`}
          title={publicationName || alt}
          role="img"
          aria-label={alt || publicationName}
        >
          <span className="font-display font-black text-[11px] leading-tight text-[#FF5A1F] tracking-wider text-center truncate max-w-full px-0.5">
            {initials.length > 5 ? initials.slice(0, 4) : initials}
          </span>
          <span className="text-[7px] font-mono font-bold text-[#677E9E] tracking-tighter uppercase">
            OTZ
          </span>
        </div>
      );
    }

    // Cover Fallback
    return (
      <div
        className={`relative w-full h-full bg-gradient-to-br from-[#0B1E3B] via-[#0F2444] to-[#132A4F] border-b border-[#1E375C] flex flex-col justify-between p-4 overflow-hidden select-none ${className}`}
        role="img"
        aria-label={alt || publicationName}
      >
        {/* Subtle grid pattern texture */}
        <div
          className="absolute inset-0 opacity-15 pointer-events-none"
          style={{
            backgroundImage:
              "linear-gradient(to right, #1E375C 1px, transparent 1px), linear-gradient(to bottom, #1E375C 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }}
        />

        {/* Top bar with category */}
        <div className="relative z-10 flex items-center justify-between">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[9px] font-mono font-bold uppercase tracking-wider bg-[#0B1E3B]/90 text-[#FF5A1F] border border-[#1E375C]">
            {category || "Print Media"}
          </span>
          <span className="text-[9px] font-mono text-[#677E9E] tracking-wider uppercase">
            OTZ Verified
          </span>
        </div>

        {/* Centered Monogram & Name */}
        <div className="relative z-10 text-center my-auto py-2">
          <div className="text-xl sm:text-2xl font-black font-display text-white tracking-wider drop-shadow-sm uppercase">
            {initials}
          </div>
          <div className="text-[11px] font-medium text-[#A5B5CD] truncate max-w-[90%] mx-auto mt-0.5">
            {publicationName || alt}
          </div>
        </div>

        {/* Bottom accent bar */}
        <div className="relative z-10 flex items-center justify-between border-t border-[#1E375C]/50 pt-1.5 text-[9px] font-mono text-[#677E9E]">
          <span className="flex items-center gap-1">
            <Newspaper className="w-2.5 h-2.5 text-[#FF5A1F]" />
            PRINT EDITION
          </span>
          <span className="text-[#FF5A1F] font-bold">AUDITED</span>
        </div>
      </div>
    );
  }

  // Normal image rendering with smooth skeleton transition and onError fallback
  return (
    <div className={`relative w-full h-full overflow-hidden ${isLogo ? "flex items-center justify-center" : ""}`}>
      {/* Background skeleton/placeholder to prevent flashes or empty frames while loading */}
      {!isLoaded && (
        <div className="absolute inset-0 bg-[#0B1E3B] animate-pulse flex items-center justify-center z-0">
          <div className="w-4 h-4 rounded-full border-2 border-[#1E375C] border-t-[#FF5A1F] animate-spin" />
        </div>
      )}

      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={(el) => {
          if (el && el.complete && el.naturalWidth > 0 && loadedSrc !== src) {
            setLoadedSrc(src);
          }
        }}
        src={src}
        alt={alt || publicationName || "Publication"}
        loading={priority ? "eager" : loading}
        decoding="async"
        onLoad={() => setLoadedSrc(src)}
        onError={() => setFailedSrc(src)}
        className={`${className} ${
          isLoaded ? "opacity-100" : "opacity-0"
        } transition-opacity duration-200 ${
          isLogo ? "w-full h-full object-contain" : "w-full h-full object-cover object-center"
        }`}
      />
    </div>
  );
}
