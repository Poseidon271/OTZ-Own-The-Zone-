"use client";

import React, { useState, useMemo, useCallback, useSyncExternalStore, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import Navbar from "@/components/Navbar";
import BagDrawer from "@/components/BagDrawer";
import MdiIcon from "@/components/MdiIcon";
import { ColumnLines } from "@/components/scrollx/column-lines";
import MarketplaceSidebar from "@/components/marketplace/MarketplaceSidebar";
import MarketplaceCard from "@/components/marketplace/MarketplaceCard";
import ListingDetailDrawer from "@/components/marketplace/ListingDetailDrawer";
import MarketplaceEnquiryModal from "@/components/marketplace/MarketplaceEnquiryModal";
import MarketplaceSkeletonGrid from "@/components/marketplace/MarketplaceSkeletonGrid";
import { useBag } from "@/context/BagContext";
import {
  MARKETPLACE_LISTINGS,
  filterMarketplaceListings,
  sortAndPlaceListings,
} from "@/data/marketplaceListings";
import {
  SORT_OPTIONS,
  getCategoryById,
  getTotalTaxonomyOptionCount,
  MARKETPLACE_CATEGORIES,
} from "@/data/marketplaceTaxonomy";
import {
  Search,
  SlidersHorizontal,
  X,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Bookmark,
  Sparkles,
  FilterX,
} from "lucide-react";
import PublicationImage from "@/components/marketplace/PublicationImage";

const INITIAL_FILTERS = {
  locations: [],
  formats: [],
  languages: [],
  contextual: [],
  targetGroups: [],
  rateCardAvailableOnly: false,
  verifiedOnly: false,
};

const DESKTOP_MQ = "(min-width: 768px)";
const subscribeDesktopMq = (callback) => {
  const mql = window.matchMedia(DESKTOP_MQ);
  mql.addEventListener("change", callback);
  return () => mql.removeEventListener("change", callback);
};
const getDesktopMqSnapshot = () => window.matchMedia(DESKTOP_MQ).matches;
const getDesktopMqServerSnapshot = () => false;

function MarketplaceDiscoveryContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { cartCount, setIsBagOpen } = useBag();
  const isDesktopViewport = useSyncExternalStore(
    subscribeDesktopMq,
    getDesktopMqSnapshot,
    getDesktopMqServerSnapshot
  );

  const initialQuery = searchParams.get("q") || "";
  const initialCategory = searchParams.get("category") || "all";
  const initialOption = searchParams.get("option") || null;

  const [selectedCategory, setSelectedCategory] = useState(initialCategory);
  const [selectedSubOption, setSelectedSubOption] = useState(initialOption);
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [sortBy, setSortBy] = useState("recommended");
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);

  // Detail Drawer & Enquiry Modal state
  const [detailListing, setDetailListing] = useState(null);
  const [enquiryState, setEnquiryState] = useState({
    isOpen: false,
    listing: null,
    selectedOption: null,
    mode: "listing",
  });

  const totalOptionsCount = useMemo(() => getTotalTaxonomyOptionCount(), []);
  const activeCategoryObj = useMemo(
    () => getCategoryById(selectedCategory),
    [selectedCategory]
  );

  const handleSelectCategory = useCallback((catId) => {
    setSelectedCategory(catId);
    setSelectedSubOption(null);
    // Reset category-specific format & contextual selections when switching categories
    setFilters((prev) => ({
      ...prev,
      formats: [],
      contextual: [],
    }));
  }, []);

  const handleFilterChange = useCallback((key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  }, []);

  const handleClearAll = () => {
    setSelectedCategory("all");
    setSelectedSubOption(null);
    setSearchQuery("");
    setFilters(INITIAL_FILTERS);
  };

  const removeChip = useCallback((type, value) => {
    if (type === "category") {
      handleSelectCategory("all");
    } else if (type === "subOption") {
      setSelectedSubOption(null);
    } else if (type === "search") {
      setSearchQuery("");
    } else if (type === "rateCardAvailableOnly") {
      handleFilterChange("rateCardAvailableOnly", false);
    } else if (type === "verifiedOnly") {
      handleFilterChange("verifiedOnly", false);
    } else {
      setFilters((prev) => ({
        ...prev,
        [type]: (prev[type] || []).filter((item) => item !== value),
      }));
    }
  }, [handleSelectCategory, handleFilterChange]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (selectedCategory !== "all") count += 1;
    if (selectedSubOption) count += 1;
    if (searchQuery.trim()) count += 1;
    count += (filters.locations || []).length;
    count += (filters.formats || []).length;
    count += (filters.languages || []).length;
    count += (filters.contextual || []).length;
    count += (filters.targetGroups || []).length;
    if (filters.rateCardAvailableOnly) count += 1;
    if (filters.verifiedOnly) count += 1;
    return count;
  }, [selectedCategory, selectedSubOption, searchQuery, filters]);

  const filteredListings = useMemo(() => {
    return filterMarketplaceListings(MARKETPLACE_LISTINGS, {
      selectedCategory,
      selectedSubOption,
      searchQuery,
      ...filters,
    });
  }, [selectedCategory, selectedSubOption, searchQuery, filters]);

  const sortedListings = useMemo(() => {
    return sortAndPlaceListings(filteredListings, sortBy);
  }, [filteredListings, sortBy]);

  // Max 2 sponsored badges promoted in first viewport matching active filters
  const promotedSponsoredIds = useMemo(() => {
    const ids = new Set();
    for (const item of sortedListings) {
      if (item.isSponsored && ids.size < 2) {
        ids.add(item.id);
      }
    }
    return ids;
  }, [sortedListings]);

  const handleOpenEnquire = (listing, option = null) => {
    setEnquiryState({
      isOpen: true,
      listing,
      selectedOption: option,
      mode: listing ? "listing" : "recommendation",
    });
  };

  const handleOpenRecommendation = () => {
    setEnquiryState({
      isOpen: true,
      listing: null,
      selectedOption: null,
      mode: "recommendation",
    });
  };

  // Build active filter chips
  const activeChips = useMemo(() => {
    const chips = [];
    if (activeCategoryObj) {
      chips.push({
        key: `cat-${activeCategoryObj.id}`,
        label: `Category: ${activeCategoryObj.name}`,
        onRemove: () => removeChip("category"),
      });
    }
    if (selectedSubOption) {
      chips.push({
        key: `sub-${selectedSubOption}`,
        label: `Option: ${selectedSubOption}`,
        onRemove: () => removeChip("subOption"),
      });
    }
    if (searchQuery.trim()) {
      chips.push({
        key: "search",
        label: `Search: "${searchQuery.trim()}"`,
        onRemove: () => removeChip("search"),
      });
    }
    (filters.locations || []).forEach((loc) =>
      chips.push({
        key: `loc-${loc}`,
        label: loc,
        onRemove: () => removeChip("locations", loc),
      })
    );
    (filters.formats || []).forEach((fmt) =>
      chips.push({
        key: `fmt-${fmt}`,
        label: fmt,
        onRemove: () => removeChip("formats", fmt),
      })
    );
    (filters.languages || []).forEach((lang) =>
      chips.push({
        key: `lang-${lang}`,
        label: lang,
        onRemove: () => removeChip("languages", lang),
      })
    );
    (filters.contextual || []).forEach((ctx) =>
      chips.push({
        key: `ctx-${ctx}`,
        label: ctx,
        onRemove: () => removeChip("contextual", ctx),
      })
    );
    (filters.targetGroups || []).forEach((tg) =>
      chips.push({
        key: `tg-${tg}`,
        label: tg,
        onRemove: () => removeChip("targetGroups", tg),
      })
    );
    if (filters.rateCardAvailableOnly) {
      chips.push({
        key: "rate-card-only",
        label: "Rate card available",
        onRemove: () => removeChip("rateCardAvailableOnly"),
      });
    }
    if (filters.verifiedOnly) {
      chips.push({
        key: "verified-only",
        label: "Verified media owner",
        onRemove: () => removeChip("verifiedOnly"),
      });
    }
    return chips;
  }, [activeCategoryObj, selectedSubOption, searchQuery, filters]);

  return (
    <div className="theme-dark min-h-screen relative flex flex-col bg-[#0B1E3B] text-white font-sans antialiased overflow-x-hidden">
      {/* Background ScrollX Grid Lines */}
      <ColumnLines
        columnWidth={80}
        columnCount={16}
        radialFadeStart={25}
        radialFadeEnd={70}
        noiseOpacity={0.03}
        className="absolute inset-0 z-0 pointer-events-none"
      />

      {/* Ambient Glow Overlays */}
      <div
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background:
            "radial-gradient(circle at 92% 14%, rgba(255, 90, 31, 0.1) 0%, transparent 42%), radial-gradient(circle at 8% 70%, rgba(19, 35, 60, 0.5) 0%, transparent 55%)",
        }}
      />

      {/* Top Navigation Bar */}
      <Navbar onLogoClick={() => router.push("/")} />

      {/* Main Discovery Container */}
      <main className="relative z-10 flex-grow pt-24 sm:pt-28 pb-16 px-4 sm:px-6 lg:px-8 max-w-[1440px] mx-auto w-full text-left">
        {/* Compact Header Strip */}
        <div className="mb-6 flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div className="space-y-2">
            {/* Breadcrumb */}
            <nav aria-label="Breadcrumb">
              <ol className="flex items-center space-x-2 text-xs text-[#A5B5CD] font-medium">
                <li>
                  <Link href="/" className="hover:text-white transition-colors">
                    Home
                  </Link>
                </li>
                <li className="flex items-center space-x-2">
                  <ChevronRight className="w-3.5 h-3.5 text-[#677E9E]" />
                  <button
                    type="button"
                    onClick={() => handleSelectCategory("all")}
                    className={`cursor-pointer transition-colors ${
                      activeCategoryObj
                        ? "hover:text-white text-[#A5B5CD]"
                        : "text-[#FF5A1F] font-semibold"
                    }`}
                  >
                    Marketplace
                  </button>
                </li>
                {activeCategoryObj && (
                  <li className="flex items-center space-x-2">
                    <ChevronRight className="w-3.5 h-3.5 text-[#677E9E]" />
                    <span className="text-[#FF5A1F] font-semibold">
                      {activeCategoryObj.name}
                    </span>
                  </li>
                )}
              </ol>
            </nav>

            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight font-display">
                {activeCategoryObj
                  ? `${activeCategoryObj.name} Media Marketplace`
                  : "OTZ Media Marketplace"}
              </h1>
              <span className="inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-[#FF5A1F] bg-[#FF5A1F]/15 px-2.5 py-1 rounded-full border border-[#FF5A1F]/30">
                <Sparkles className="w-3 h-3" />
                <span>
                  {MARKETPLACE_CATEGORIES.length} Categories • {totalOptionsCount} Options
                </span>
              </span>
            </div>

            <p className="text-xs sm:text-sm text-[#A5B5CD] max-w-3xl">
              {activeCategoryObj
                ? activeCategoryObj.description
                : "Browse verified advertising inventory across Print, Outdoor, Airport, Cinema, Digital, CTV, Radio, Influencers, BTL, Sports & PR."}
            </p>
          </div>

          {/* Right Header Controls: Shortlist & Concierge */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsBagOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#101828] hover:bg-[#13233C] border border-white/[0.1] text-xs font-semibold text-white transition-colors cursor-pointer"
            >
              <Bookmark className="w-3.5 h-3.5 text-[#FF5A1F]" />
              <span>Shortlist</span>
              <span className="px-1.5 py-0.5 rounded-full bg-[#FF5A1F] text-white text-[10px] font-mono font-bold">
                {cartCount}
              </span>
            </button>

            <button
              type="button"
              onClick={handleOpenRecommendation}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#13233C] hover:bg-[#192F52] border border-[#FF5A1F]/40 text-xs font-semibold text-white transition-colors cursor-pointer"
            >
              <span>Need a custom plan?</span>
            </button>
          </div>
        </div>

        {/* TWO-COLUMN DISCOVERY SHELL */}
        <div className="flex flex-col lg:flex-row items-start gap-6">
          {/* LEFT SIDEBAR (Desktop Sticky) */}
          <div className="hidden lg:block w-72 xl:w-80 shrink-0 sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto custom-scrollbar pr-0.5">
            <MarketplaceSidebar
              allListings={MARKETPLACE_LISTINGS}
              selectedCategory={selectedCategory}
              selectedSubOption={selectedSubOption}
              onSelectCategory={handleSelectCategory}
              onSelectSubOption={setSelectedSubOption}
              filters={filters}
              onFilterChange={handleFilterChange}
              onClearAll={handleClearAll}
              activeFilterCount={activeFilterCount}
            />
          </div>

<<<<<<< Updated upstream
          {/* RIGHT MAIN CONTENT AREA */}
          <div className="flex-1 min-w-0 w-full space-y-5">
            {/* TOP SEARCH & CONTROL BAR */}
            <div className="bg-[#101828] border border-white/[0.08] rounded-xl p-3.5 sm:p-4 space-y-3 shadow-[0_6px_24px_rgba(0,0,0,0.25)]">
              <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
                {/* Mobile Filters Drawer Button */}
                <button
                  type="button"
                  onClick={() => setIsMobileDrawerOpen(true)}
                  className="lg:hidden inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#13233C] border border-white/[0.1] text-xs font-bold text-white cursor-pointer"
                >
                  <SlidersHorizontal className="w-4 h-4 text-[#FF5A1F]" />
                  <span>Categories &amp; Filters</span>
                  {activeFilterCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#FF5A1F] text-white text-[10px] font-mono">
                      {activeFilterCount}
=======
          {/* TWO PRIMARY SUBCATEGORY CARDS */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 pt-2">
            {/* CARD 1: NEWSPAPER */}
            <article className="group bg-[#0F2444] hover:bg-[#132A4F] rounded-xl border border-[#1E375C] hover:border-[#FF5A1F]/60 shadow-[0_4px_24px_rgba(0,0,0,0.25)] hover:shadow-[0_8px_32px_rgba(0,0,0,0.4)] transition-all duration-200 flex flex-col justify-between overflow-hidden text-left">
              <div>
                {/* Visual Header Image Container */}
                <div className="relative h-56 w-full bg-[#0B1E3B] overflow-hidden border-b border-[#1E375C]">
                  <PublicationImage
                    src="https://images.unsplash.com/photo-1504711434969-e33886168f5c?auto=format&fit=crop&q=80&w=900"
                    alt="Newspaper print advertising"
                    publicationName="Newspaper Marketplace"
                    category="Daily & Regional"
                    type="cover"
                    priority={true}
                    className="w-full h-full object-cover object-center group-hover:scale-[1.02] transition-transform duration-300"
                  />
                  {/* Subtle blend vignette */}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0F2444] via-transparent to-transparent opacity-60 pointer-events-none" />

                  <div className="absolute top-4 left-4 bg-[#0B1E3B]/90 backdrop-blur-xs px-2.5 py-1 rounded text-xs font-bold text-white border border-[#1E375C] shadow-sm flex items-center gap-1.5 z-10 pointer-events-none">
                    <Newspaper className="w-3.5 h-3.5 text-[#FF5A1F]" />
                    <span className="font-mono tracking-wider text-[11px]">DAILY &amp; REGIONAL EDITIONS</span>
                  </div>
                </div>

                {/* Card Content */}
                <div className="p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-2xl font-bold text-white font-display group-hover:text-[#FF5A1F] transition-colors">
                      Newspaper
                    </h3>
                    <span className="text-xs font-semibold text-[#A5B5CD] bg-[#132A4F] px-2.5 py-1 rounded border border-[#1E375C]">
                      {newspaperCount} Publications
                    </span>
                  </div>

                  <p className="text-sm text-[#A5B5CD] leading-relaxed">
                    Explore newspaper advertising opportunities across national, regional and local publications.
                  </p>

                  <div className="pt-2 flex flex-wrap gap-1.5 text-xs text-[#A5B5CD]">
                    <span className="bg-[#132A4F]/70 border border-[#1E375C] rounded px-2.5 py-0.5">Front Page Jackets</span>
                    <span className="bg-[#132A4F]/70 border border-[#1E375C] rounded px-2.5 py-0.5">Full Pages</span>
                    <span className="bg-[#132A4F]/70 border border-[#1E375C] rounded px-2.5 py-0.5">Half Pages</span>
                    <span className="bg-[#132A4F]/70 border border-[#1E375C] rounded px-2.5 py-0.5 font-mono">10 Languages</span>
                  </div>
                </div>
              </div>

              {/* Card Footer CTA */}
              <div className="p-6 pt-0">
                <Link
                  href="/marketplace/newspaper"
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-[#FF5A1F] hover:bg-[#E64E15] text-white text-sm font-bold tracking-wide transition-colors shadow-sm"
                >
                  <span>Explore Newspapers</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </article>

            {/* CARD 2: MAGAZINE */}
            <article className="group bg-[#0F2444] hover:bg-[#132A4F] rounded-xl border border-[#1E375C] hover:border-[#FF5A1F]/60 shadow-[0_4px_24px_rgba(0,0,0,0.25)] hover:shadow-[0_8px_32px_rgba(0,0,0,0.4)] transition-all duration-200 flex flex-col justify-between overflow-hidden text-left">
              <div>
                {/* Visual Header Image Container */}
                <div className="relative h-56 w-full bg-[#0B1E3B] overflow-hidden border-b border-[#1E375C]">
                  <PublicationImage
                    src="https://images.unsplash.com/photo-1512820790803-83ca734da794?auto=format&fit=crop&q=80&w=900"
                    alt="Magazine print advertising"
                    publicationName="Magazine Marketplace"
                    category="Periodicals & Glossies"
                    type="cover"
                    priority={true}
                    className="w-full h-full object-cover object-center group-hover:scale-[1.02] transition-transform duration-300"
                  />
                  {/* Subtle blend vignette */}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0F2444] via-transparent to-transparent opacity-60 pointer-events-none" />

                  <div className="absolute top-4 left-4 bg-[#0B1E3B]/90 backdrop-blur-xs px-2.5 py-1 rounded text-xs font-bold text-white border border-[#1E375C] shadow-sm flex items-center gap-1.5 z-10 pointer-events-none">
                    <BookOpen className="w-3.5 h-3.5 text-[#FF5A1F]" />
                    <span className="font-mono tracking-wider text-[11px]">PERIODICALS &amp; GLOSSIES</span>
                  </div>
                </div>

                {/* Card Content */}
                <div className="p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-2xl font-bold text-white font-display group-hover:text-[#FF5A1F] transition-colors">
                      Magazine
                    </h3>
                    <span className="text-xs font-semibold text-[#A5B5CD] bg-[#132A4F] px-2.5 py-1 rounded border border-[#1E375C]">
                      {magazineCount} Publications
>>>>>>> Stashed changes
                    </span>
                  )}
                </button>

                {/* Full-Width Global Search Input */}
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#677E9E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      isDesktopViewport
                        ? "Search publisher, format, city, audience or keyword..."
                        : "Search publisher, format, city..."
                    }
                    aria-label="Search marketplace inventory"
                    className={`w-full pl-10 ${
                      searchQuery ? "pr-9" : "pr-3.5"
                    } py-2.5 rounded-lg bg-[#0B1E3B] border border-white/[0.1] text-xs sm:text-sm text-white placeholder-[#677E9E] focus:outline-none focus:border-[#FF5A1F] transition-colors`}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="Clear search query"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#677E9E] hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Sort Dropdown */}
                <div className="flex items-center gap-2 shrink-0">
                  <div className="relative flex items-center w-full md:w-auto">
                    <select
                      aria-label="Sort listings"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value)}
                      className="appearance-none w-full md:w-48 pl-3.5 pr-9 py-2.5 rounded-lg bg-[#0B1E3B] border border-white/[0.1] text-xs font-semibold text-white focus:outline-none focus:border-[#FF5A1F] cursor-pointer"
                    >
                      {SORT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          Sort: {opt.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </div>
              </div>

              {/* Results Counter & Clear Filters Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/[0.06] text-xs">
                <p className="text-[#A5B5CD]">
                  Showing{" "}
                  <strong className="text-white font-mono">
                    {sortedListings.length}
                  </strong>{" "}
                  of{" "}
                  <strong className="text-white font-mono">
                    {MARKETPLACE_LISTINGS.length}
                  </strong>{" "}
                  listings
                  {activeCategoryObj ? (
                    <span>
                      {" "}
                      in <strong className="text-[#FF5A1F]">{activeCategoryObj.name}</strong>
                    </span>
                  ) : (
                    <span> across all media</span>
                  )}
                </p>

                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FF5A1F] hover:text-[#ff7a49] transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Clear Filters</span>
                  </button>
                )}
              </div>

              {/* Active Filter Chips */}
              {activeChips.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {activeChips.map((chip) => (
                    <span
                      key={chip.key}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#13233C] border border-[#FF5A1F]/40 text-[11px] font-medium text-white"
                    >
                      <span>{chip.label}</span>
                      <button
                        type="button"
                        onClick={chip.onRemove}
                        aria-label={`Remove ${chip.label}`}
                        className="text-[#A5B5CD] hover:text-white cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* 3-COLUMN RESPONSIVE INVENTORY CARD GRID */}
            {sortedListings.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                {sortedListings.map((listing) => (
                  <MarketplaceCard
                    key={listing.id}
                    listing={listing}
                    showSponsoredBadge={promotedSponsoredIds.has(listing.id)}
                    onOpenDetail={(item) => setDetailListing(item)}
                    onOpenEnquire={(item) => handleOpenEnquire(item)}
                  />
                ))}
              </div>
            ) : (
              /* EMPTY STATE */
              <div className="bg-[#101828] border border-white/[0.08] rounded-xl p-10 sm:p-14 text-center space-y-4">
                <div className="w-12 h-12 rounded-full bg-[#13233C] border border-white/[0.1] text-[#FF5A1F] flex items-center justify-center mx-auto">
                  <FilterX className="w-6 h-6" />
                </div>
                <div className="space-y-1.5 max-w-md mx-auto">
                  <h3 className="text-lg font-bold font-display text-white">
                    No inventory matches these filters
                  </h3>
                  <p className="text-xs sm:text-sm text-[#A5B5CD] leading-relaxed">
                    Try adjusting your selected category, city, or format filters — or request a tailored media plan from our buying desk.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="px-5 py-2.5 rounded-lg bg-[#13233C] hover:bg-[#192F52] border border-white/[0.12] text-xs font-bold text-white transition-colors cursor-pointer"
                  >
                    Clear filters
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenRecommendation}
                    className="px-5 py-2.5 rounded-lg bg-[#FF5A1F] hover:bg-[#E64E15] text-xs font-bold text-white transition-colors cursor-pointer shadow-md"
                  >
                    Request a media recommendation
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Mobile Filters & Categories Slide-Over Drawer */}
      {isMobileDrawerOpen && (
        <div
          className="fixed inset-0 z-[75] lg:hidden flex bg-black/75 backdrop-blur-xs"
          onClick={() => setIsMobileDrawerOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm h-full bg-[#0B1E3B] border-r border-white/[0.1] flex flex-col overflow-hidden"
          >
            <div className="px-4 py-3.5 bg-[#101828] border-b border-white/[0.08] flex items-center justify-between">
              <span className="text-xs font-mono font-bold uppercase tracking-wider text-white">
                Categories &amp; Filters
              </span>
              <button
                type="button"
                onClick={() => setIsMobileDrawerOpen(false)}
                aria-label="Close filters drawer"
                className="w-8 h-8 rounded-lg bg-[#13233C] border border-white/[0.1] text-[#A5B5CD] hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              <MarketplaceSidebar
                allListings={MARKETPLACE_LISTINGS}
                selectedCategory={selectedCategory}
                selectedSubOption={selectedSubOption}
                onSelectCategory={(cat) => {
                  handleSelectCategory(cat);
                }}
                onSelectSubOption={(opt) => {
                  setSelectedSubOption(opt);
                }}
                filters={filters}
                onFilterChange={handleFilterChange}
                onClearAll={handleClearAll}
                activeFilterCount={activeFilterCount}
              />
            </div>
            <div className="p-3 bg-[#101828] border-t border-white/[0.08]">
              <button
                type="button"
                onClick={() => setIsMobileDrawerOpen(false)}
                className="w-full py-2.5 rounded-lg bg-[#FF5A1F] hover:bg-[#E64E15] text-xs font-bold text-white cursor-pointer"
              >
                Show {sortedListings.length} Listings
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Listing Detail Drawer */}
      <ListingDetailDrawer
        listing={detailListing}
        isOpen={Boolean(detailListing)}
        onClose={() => setDetailListing(null)}
        onOpenEnquire={(item, opt) => handleOpenEnquire(item, opt)}
      />

      {/* Quick Enquiry / Recommendation Modal */}
      <MarketplaceEnquiryModal
        isOpen={enquiryState.isOpen}
        onClose={() =>
          setEnquiryState((prev) => ({ ...prev, isOpen: false }))
        }
        listing={enquiryState.listing}
        selectedOption={enquiryState.selectedOption}
        mode={enquiryState.mode}
      />

      {/* Bag / Shortlist Drawer */}
      <BagDrawer />

      {/* Global OTZ Midnight Zone Footer */}
      <footer className="relative z-10 border-t border-white/[0.08] py-10 px-6 bg-[#0B1E3B] text-[#A5B5CD]">
        <div className="max-w-[1440px] mx-auto flex flex-col md:flex-row justify-between items-center gap-6">
          <div className="flex items-center gap-3">
            <span className="font-display font-black tracking-wider text-white text-base">
              OWN THE ZONE
            </span>
            <span className="text-xs text-[#677E9E]">
              © {new Date().getFullYear()}
            </span>
          </div>

          <div className="flex flex-wrap justify-center gap-6 text-xs text-[#A5B5CD]">
            <Link href="/about" className="hover:text-white transition-colors">
              About Us
            </Link>
            <Link href="/for-brands" className="hover:text-white transition-colors">
              For Brands
            </Link>
            <Link
              href="/media-owners"
              className="hover:text-white transition-colors"
            >
              For Media Owners
            </Link>
            <Link
              href="/marketplace/newspaper"
              className="hover:text-white transition-colors"
            >
              Newspapers
            </Link>
            <Link
              href="/marketplace/magazine"
              className="hover:text-white transition-colors"
            >
              Magazines
            </Link>
            <a
              href="https://wa.me/919999999999?text=I%27m%20interested%20in%20Own%20The%20Zone%20marketplace"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 text-[#2BD67B] hover:text-[#25be6d] font-bold"
            >
              <MdiIcon name="whatsapp" className="text-base" /> Chat with Ops
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function MarketplacePage() {
  return (
    <Suspense
      fallback={
        <div className="theme-dark min-h-screen bg-[#0B1E3B] pt-28 px-6 max-w-[1440px] mx-auto">
          <MarketplaceSkeletonGrid count={6} />
        </div>
      }
    >
      <MarketplaceDiscoveryContent />
    </Suspense>
  );
}
