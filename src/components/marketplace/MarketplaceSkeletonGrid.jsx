"use client";

import React from "react";

export default function MarketplaceSkeletonGrid({ count = 6 }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="bg-[#101828] border border-white/[0.08] rounded-xl overflow-hidden animate-pulse"
        >
          <div className="h-40 w-full bg-[#13233C]" />
          <div className="p-4 space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-2 flex-1">
                <div className="h-4 bg-[#13233C] rounded w-3/4" />
                <div className="h-3 bg-[#13233C] rounded w-1/2" />
              </div>
              <div className="w-9 h-9 rounded-lg bg-[#13233C] shrink-0" />
            </div>
            <div className="h-12 bg-[#0B1E3B]/80 rounded-md border border-white/[0.05]" />
            <div className="space-y-2">
              <div className="h-3 bg-[#13233C] rounded w-2/3" />
              <div className="h-3 bg-[#13233C] rounded w-4/5" />
            </div>
            <div className="flex gap-2.5 pt-1">
              <div className="h-9 bg-[#13233C] rounded-lg flex-1" />
              <div className="h-9 bg-[#FF5A1F]/30 rounded-lg flex-[1.35]" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
