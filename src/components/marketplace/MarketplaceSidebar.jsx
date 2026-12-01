"use client";

import React, { useState, useMemo } from "react";
import {
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Layers,
  MapPin,
  SlidersHorizontal,
  Languages,
  Radio,
  Users2,
  ShieldCheck,
  Plane,
  Clapperboard,
  MonitorPlay,
  Users,
  Tv2,
  Newspaper,
  Store,
  Maximize2,
  Trophy,
  Tv,
  BookOpen,
  FileText,
  Sparkles,
} from "lucide-react";
import LocationAutocomplete from "./LocationAutocomplete";
import OtzCheckbox from "./OtzCheckbox";
import {
  MARKETPLACE_CATEGORIES,
  LANGUAGES_LIST,
  TARGET_GROUPS_LIST,
  DEFAULT_CONTEXTUAL_OPTIONS,
  getCategoryById,
} from "@/data/marketplaceTaxonomy";

const CATEGORY_ICON_MAP = {
  Plane,
  Clapperboard,
  MonitorPlay,
  Users,
  Tv2,
  Newspaper,
  MapPin,
  Store,
  Maximize2,
  Radio,
  Trophy,
  Tv,
  BookOpen,
  FileText,
};

function CategoryIcon({ name, className = "w-3.5 h-3.5" }) {
  const Icon = CATEGORY_ICON_MAP[name] || Layers;
  return <Icon className={className} />;
}

function AccordionGroup({
  title,
  icon: Icon,
  isOpen,
  onToggle,
  activeCount = 0,
  children,
}) {
  return (
    <div className="border-t border-white/[0.08] pt-3.5">
      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-center justify-between text-left group cursor-pointer py-1"
      >
        <div className="flex items-center gap-2 min-w-0">
          {Icon && <Icon className="w-3.5 h-3.5 text-[#FF5A1F] shrink-0" />}
          <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#A5B5CD] group-hover:text-white transition-colors truncate">
            {title}
          </span>
          {activeCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-[#FF5A1F]/20 border border-[#FF5A1F]/40 text-[#FF5A1F] text-[10px] font-mono font-bold">
              {activeCount}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#677E9E] group-hover:text-white transition-transform duration-200 shrink-0 ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </button>
      {isOpen && <div className="mt-2.5 space-y-1.5">{children}</div>}
    </div>
  );
}

function ExpandableCheckboxList({
  options,
  counts,
  selectedValues,
  onToggleValue,
  initialVisible = 6,
  groupName,
}) {
  const [isExpanded, setIsExpanded] = useState(false);

  const visibleOptions = isExpanded ? options : options.slice(0, initialVisible);
  const hiddenCount = Math.max(0, options.length - initialVisible);

  return (
    <div className="space-y-0.5">
      {visibleOptions.map((opt) => (
        <OtzCheckbox
          key={`${groupName}-${opt}`}
          name={groupName}
          value={opt}
          label={opt}
          count={counts[opt] ?? 0}
          checked={selectedValues.includes(opt)}
          onChange={() => onToggleValue(opt)}
        />
      ))}
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          className="mt-1 text-[11px] font-semibold text-[#FF5A1F] hover:text-[#ff7a49] transition-colors cursor-pointer inline-flex items-center gap-1 py-1"
        >
          {isExpanded ? "Show less" : `+ ${hiddenCount} More`}
        </button>
      )}
    </div>
  );
}

export default function MarketplaceSidebar({
  allListings = [],
  selectedCategory = "all",
  selectedSubOption = null,
  onSelectCategory,
  onSelectSubOption,
  filters,
  onFilterChange,
  onClearAll,
  activeFilterCount = 0,
}) {
  // Track expanded categories in the Browse Categories tree
  const [expandedCategories, setExpandedCategories] = useState(() =>
    selectedCategory && selectedCategory !== "all" ? { [selectedCategory]: true } : {}
  );

  // Track expanded sub-option lists inside large categories
  const [expandedCategoryOptions, setExpandedCategoryOptions] = useState({});

  // Track accordion open/closed states
  const [openGroups, setOpenGroups] = useState({
    categories: true,
    location: true,
    formats: true,
    languages: true,
    contextual: true,
    targetGroups: true,
    verification: true,
  });

  const toggleGroup = (key) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const activeCategoryObj = useMemo(
    () => getCategoryById(selectedCategory),
    [selectedCategory]
  );

  // Scope for computing live facet counts (respects selectedCategory)
  const categoryScopedListings = useMemo(() => {
    if (!selectedCategory || selectedCategory === "all") return allListings;
    return allListings.filter((item) => item.categoryId === selectedCategory);
  }, [allListings, selectedCategory]);

  // Category counts across all listings
  const categoryCounts = useMemo(() => {
    const counts = {};
    MARKETPLACE_CATEGORIES.forEach((c) => {
      counts[c.id] = 0;
    });
    allListings.forEach((item) => {
      if (counts[item.categoryId] !== undefined) {
        counts[item.categoryId] += 1;
      }
    });
    return counts;
  }, [allListings]);

  // Sub-option counts per category
  const getSubOptionCount = (catId, optName) => {
    const optLower = optName.toLowerCase();
    return allListings.filter(
      (item) =>
        item.categoryId === catId &&
        (item.primaryOption?.toLowerCase() === optLower ||
          item.categoryOptions?.some((o) => o.toLowerCase() === optLower) ||
          item.formats?.some((f) => f.toLowerCase() === optLower) ||
          item.contextualTags?.some((t) => t.toLowerCase() === optLower))
    ).length;
  };

  // Dynamic AD OPTIONS / FORMATS list based on selected category
  const formatOptions = useMemo(() => {
    if (activeCategoryObj) {
      return activeCategoryObj.options;
    }
    const set = new Set();
    allListings.forEach((item) => {
      (item.formats || []).forEach((f) => set.add(f));
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeCategoryObj, allListings]);

  const formatCounts = useMemo(() => {
    const map = {};
    formatOptions.forEach((fmt) => {
      map[fmt] = categoryScopedListings.filter(
        (item) =>
          item.formats?.includes(fmt) ||
          item.categoryOptions?.includes(fmt) ||
          item.primaryOption === fmt
      ).length;
    });
    return map;
  }, [formatOptions, categoryScopedListings]);

  const languageCounts = useMemo(() => {
    const map = {};
    LANGUAGES_LIST.forEach((lang) => {
      map[lang] = categoryScopedListings.filter((item) => {
        if (lang === "Multiple languages") {
          return item.languages?.includes("Multiple languages") || (item.languages?.length || 0) >= 3;
        }
        return item.languages?.includes(lang);
      }).length;
    });
    return map;
  }, [categoryScopedListings]);

  const contextualTitle = activeCategoryObj
    ? activeCategoryObj.contextualFilterTitle
    : "FREQUENCY / EDITION / NETWORK";

  const contextualOptions = activeCategoryObj
    ? activeCategoryObj.contextualOptions
    : DEFAULT_CONTEXTUAL_OPTIONS;

  const contextualCounts = useMemo(() => {
    const map = {};
    contextualOptions.forEach((opt) => {
      map[opt] = categoryScopedListings.filter(
        (item) =>
          item.contextualTags?.includes(opt) ||
          item.categoryOptions?.includes(opt) ||
          item.subtitle?.toLowerCase().includes(opt.toLowerCase())
      ).length;
    });
    return map;
  }, [contextualOptions, categoryScopedListings]);

  const targetGroupCounts = useMemo(() => {
    const map = {};
    TARGET_GROUPS_LIST.forEach((tg) => {
      map[tg] = categoryScopedListings.filter((item) =>
        item.targetGroups?.includes(tg)
      ).length;
    });
    return map;
  }, [categoryScopedListings]);

  const rateCardCount = useMemo(
    () => categoryScopedListings.filter((item) => item.rateCardStatus === "available").length,
    [categoryScopedListings]
  );

  const verifiedCount = useMemo(
    () => categoryScopedListings.filter((item) => item.isVerified).length,
    [categoryScopedListings]
  );

  const handleToggleArrayFilter = (key, value) => {
    const current = filters[key] || [];
    const next = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
    onFilterChange(key, next);
  };

  const handleCategoryClick = (catId) => {
    onSelectCategory(catId);
    if (catId !== "all") {
      setExpandedCategories((prev) => ({ ...prev, [catId]: true }));
    }
  };

  const toggleCategoryExpand = (e, catId) => {
    e.stopPropagation();
    setExpandedCategories((prev) => ({ ...prev, [catId]: !prev[catId] }));
  };

  return (
    <aside
      aria-label="Marketplace Filters & Categories"
      className="w-full bg-[#101828] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-4 text-left shadow-[0_8px_32px_rgba(0,0,0,0.3)]"
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-[#FF5A1F]" />
          <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-white">
            Discover &amp; Filter
          </h2>
        </div>
        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FF5A1F] hover:text-[#ff7a49] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset ({activeFilterCount})</span>
          </button>
        )}
      </div>

      {/* 1. BROWSE CATEGORIES TREE */}
      <div>
        <button
          type="button"
          onClick={() => toggleGroup("categories")}
          className="w-full flex items-center justify-between text-left group cursor-pointer py-1"
        >
          <div className="flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-[#FF5A1F]" />
            <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#A5B5CD] group-hover:text-white transition-colors">
              Browse Categories
            </span>
          </div>
          <ChevronDown
            className={`w-3.5 h-3.5 text-[#677E9E] transition-transform duration-200 ${
              openGroups.categories ? "rotate-180" : ""
            }`}
          />
        </button>

        {openGroups.categories && (
          <div className="mt-2.5 space-y-1">
            {/* All media root node */}
            <button
              type="button"
              onClick={() => handleCategoryClick("all")}
              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                selectedCategory === "all" && !selectedSubOption
                  ? "bg-[#FF5A1F] text-white shadow-sm"
                  : "text-[#A5B5CD] hover:bg-[#13233C] hover:text-white"
              }`}
            >
              <span className="flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5" />
                <span>All media</span>
              </span>
              <span
                className={`text-[11px] font-mono ${
                  selectedCategory === "all" && !selectedSubOption
                    ? "text-white/90"
                    : "text-[#677E9E]"
                }`}
              >
                ({allListings.length})
              </span>
            </button>

            {/* All 14 PRD Categories */}
            <div className="space-y-0.5 pt-1">
              {MARKETPLACE_CATEGORIES.map((cat) => {
                const isSelected = selectedCategory === cat.id;
                const isExpanded = Boolean(expandedCategories[cat.id]);
                const showAllSubOpts = Boolean(expandedCategoryOptions[cat.id]);
                const visibleSubOptions = showAllSubOpts
                  ? cat.options
                  : cat.options.slice(0, 7);
                const extraSubCount = Math.max(0, cat.options.length - 7);

                return (
                  <div key={cat.id} className="rounded-lg overflow-hidden">
                    <div
                      className={`flex items-center justify-between rounded-lg transition-colors ${
                        isSelected && !selectedSubOption
                          ? "bg-[#13233C] border border-[#FF5A1F]/50 text-white"
                          : isSelected
                          ? "bg-[#13233C]/70 text-white"
                          : "text-[#A5B5CD] hover:bg-[#13233C]/50 hover:text-white"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleCategoryClick(cat.id)}
                        className="flex-1 flex items-center justify-between px-2.5 py-1.5 text-left text-xs font-medium cursor-pointer min-w-0"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <CategoryIcon
                            name={cat.icon}
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isSelected ? "text-[#FF5A1F]" : "text-[#677E9E]"
                            }`}
                          />
                          <span className="truncate">{cat.name}</span>
                        </span>
                        <span className="text-[11px] font-mono text-[#677E9E] ml-1.5 shrink-0">
                          ({categoryCounts[cat.id] || 0})
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => toggleCategoryExpand(e, cat.id)}
                        aria-label={`Toggle ${cat.name} options`}
                        className="p-1.5 text-[#677E9E] hover:text-white cursor-pointer shrink-0"
                      >
                        <ChevronRight
                          className={`w-3.5 h-3.5 transition-transform duration-150 ${
                            isExpanded ? "rotate-90 text-[#FF5A1F]" : ""
                          }`}
                        />
                      </button>
                    </div>

                    {/* Expandable nested inventory options */}
                    {isExpanded && (
                      <div className="ml-4 pl-2.5 border-l border-white/[0.08] my-1 space-y-0.5">
                        {visibleSubOptions.map((opt) => {
                          const isOptActive =
                            isSelected && selectedSubOption === opt;
                          const optCount = getSubOptionCount(cat.id, opt);
                          return (
                            <button
                              key={`${cat.id}-${opt}`}
                              type="button"
                              onClick={() => {
                                if (isOptActive) {
                                  onSelectSubOption(null);
                                } else {
                                  if (selectedCategory !== cat.id) {
                                    onSelectCategory(cat.id);
                                  }
                                  onSelectSubOption(opt);
                                }
                              }}
                              className={`w-full flex items-center justify-between px-2 py-1 rounded text-[11px] transition-colors cursor-pointer text-left ${
                                isOptActive
                                  ? "bg-[#FF5A1F]/20 text-[#FF5A1F] font-semibold"
                                  : "text-[#A5B5CD] hover:text-white hover:bg-white/[0.04]"
                              }`}
                            >
                              <span className="truncate pr-2">{opt}</span>
                              {optCount > 0 && (
                                <span className="text-[10px] font-mono text-[#677E9E] shrink-0">
                                  ({optCount})
                                </span>
                              )}
                            </button>
                          );
                        })}

                        {extraSubCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCategoryOptions((prev) => ({
                                ...prev,
                                [cat.id]: !prev[cat.id],
                              }))
                            }
                            className="px-2 py-1 text-[11px] font-semibold text-[#FF5A1F] hover:text-[#ff7a49] cursor-pointer"
                          >
                            {showAllSubOpts ? "Show less" : `+ ${extraSubCount} More`}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 2. LOCATION FILTER */}
      <AccordionGroup
        title="LOCATION"
        icon={MapPin}
        isOpen={openGroups.location}
        onToggle={() => toggleGroup("location")}
        activeCount={(filters.locations || []).length}
      >
        <LocationAutocomplete
          selectedLocations={filters.locations || []}
          onLocationChange={(locs) => onFilterChange("locations", locs)}
          placeholder="Search city, state or region..."
        />
      </AccordionGroup>

      {/* 3. AD OPTIONS / FORMATS */}
      <AccordionGroup
        title="AD OPTIONS / FORMATS"
        icon={SlidersHorizontal}
        isOpen={openGroups.formats}
        onToggle={() => toggleGroup("formats")}
        activeCount={(filters.formats || []).length}
      >
        <ExpandableCheckboxList
          groupName="formats"
          options={formatOptions}
          counts={formatCounts}
          selectedValues={filters.formats || []}
          onToggleValue={(val) => handleToggleArrayFilter("formats", val)}
          initialVisible={6}
        />
      </AccordionGroup>

      {/* 4. LANGUAGES */}
      <AccordionGroup
        title="LANGUAGES"
        icon={Languages}
        isOpen={openGroups.languages}
        onToggle={() => toggleGroup("languages")}
        activeCount={(filters.languages || []).length}
      >
        <ExpandableCheckboxList
          groupName="languages"
          options={LANGUAGES_LIST}
          counts={languageCounts}
          selectedValues={filters.languages || []}
          onToggleValue={(val) => handleToggleArrayFilter("languages", val)}
          initialVisible={6}
        />
      </AccordionGroup>

      {/* 5. CONTEXTUAL FREQUENCY / EDITION / NETWORK */}
      <AccordionGroup
        title={contextualTitle}
        icon={Radio}
        isOpen={openGroups.contextual}
        onToggle={() => toggleGroup("contextual")}
        activeCount={(filters.contextual || []).length}
      >
        <ExpandableCheckboxList
          groupName="contextual"
          options={contextualOptions}
          counts={contextualCounts}
          selectedValues={filters.contextual || []}
          onToggleValue={(val) => handleToggleArrayFilter("contextual", val)}
          initialVisible={6}
        />
      </AccordionGroup>

      {/* 6. TARGET GROUP */}
      <AccordionGroup
        title="TARGET GROUP"
        icon={Users2}
        isOpen={openGroups.targetGroups}
        onToggle={() => toggleGroup("targetGroups")}
        activeCount={(filters.targetGroups || []).length}
      >
        <ExpandableCheckboxList
          groupName="targetGroups"
          options={TARGET_GROUPS_LIST}
          counts={targetGroupCounts}
          selectedValues={filters.targetGroups || []}
          onToggleValue={(val) => handleToggleArrayFilter("targetGroups", val)}
          initialVisible={5}
        />
      </AccordionGroup>

      {/* 7. RATE CARD & VERIFICATION TOGGLES */}
      <AccordionGroup
        title="RATE CARD & VERIFICATION"
        icon={ShieldCheck}
        isOpen={openGroups.verification}
        onToggle={() => toggleGroup("verification")}
        activeCount={
          (filters.rateCardAvailableOnly ? 1 : 0) + (filters.verifiedOnly ? 1 : 0)
        }
      >
        <div className="space-y-2 pt-0.5">
          <label className="flex items-center justify-between gap-2 cursor-pointer py-1 group">
            <span className="text-xs text-[#A5B5CD] group-hover:text-white transition-colors">
              Rate card available{" "}
              <span className="text-[11px] font-mono text-[#677E9E]">
                ({rateCardCount})
              </span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(filters.rateCardAvailableOnly)}
              onClick={() =>
                onFilterChange("rateCardAvailableOnly", !filters.rateCardAvailableOnly)
              }
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                filters.rateCardAvailableOnly ? "bg-[#FF5A1F]" : "bg-[#132A4F] border border-[#1E375C]"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                  filters.rateCardAvailableOnly ? "translate-x-4.5" : "translate-x-1"
                }`}
              />
            </button>
          </label>

          <label className="flex items-center justify-between gap-2 cursor-pointer py-1 group">
            <span className="text-xs text-[#A5B5CD] group-hover:text-white transition-colors">
              Verified media owner{" "}
              <span className="text-[11px] font-mono text-[#677E9E]">
                ({verifiedCount})
              </span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(filters.verifiedOnly)}
              onClick={() => onFilterChange("verifiedOnly", !filters.verifiedOnly)}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                filters.verifiedOnly ? "bg-[#FF5A1F]" : "bg-[#132A4F] border border-[#1E375C]"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                  filters.verifiedOnly ? "translate-x-4.5" : "translate-x-1"
                }`}
              />
            </button>
          </label>
        </div>
      </AccordionGroup>
    </aside>
  );
}
