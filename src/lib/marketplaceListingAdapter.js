import { MARKETPLACE_CATEGORIES } from "@/data/marketplaceTaxonomy";

const CATEGORY_ALIASES = {
  ooh: "outdoor",
  outdoor: "outdoor",
  "outdoor & ooh": "outdoor",
  billboard: "outdoor",
  print: "newspaper",
  newspaper: "newspaper",
  newspapers: "newspaper",
  "print media": "newspaper",
  magazine: "magazine",
  magazines: "magazine",
  tv: "television",
  television: "television",
  "television & ott": "television",
  radio: "radio",
  "radio & fm": "radio",
  digital: "digital",
  "digital & ctv": "digital",
  ctv: "ctv",
  cinema: "cinema",
  "cinema screens": "cinema",
  airport: "airport",
  "transit & aviation": "airport",
  influencer: "influencer",
  "influencer-creator": "influencer",
  influencers: "influencer",
  btl: "btl",
  "events & sponsorships": "btl",
  "event or venue": "btl",
  hyperlocal: "hyperlocal",
  sports: "sports",
  "digital pr": "digital-pr",
  "digital-pr": "digital-pr",
};

const VALID_CATEGORY_IDS = new Set(MARKETPLACE_CATEGORIES.map((c) => c.id));

export function resolveMarketplaceCategoryId(rawMediaType, metadata = {}) {
  const metaCat =
    typeof metadata?.category_id === "string" ? metadata.category_id.trim().toLowerCase() : "";
  if (metaCat && VALID_CATEGORY_IDS.has(metaCat)) {
    return metaCat;
  }

  const normalized = String(rawMediaType || "").trim().toLowerCase();
  if (VALID_CATEGORY_IDS.has(normalized)) {
    return normalized;
  }
  if (CATEGORY_ALIASES[normalized]) {
    return CATEGORY_ALIASES[normalized];
  }

  if (normalized.includes("magazine")) return "magazine";
  if (normalized.includes("newspaper") || normalized.includes("print")) return "newspaper";
  if (normalized.includes("airport") || normalized.includes("aviation")) return "airport";
  if (normalized.includes("cinema") || normalized.includes("multiplex")) return "cinema";
  if (normalized.includes("influencer") || normalized.includes("creator")) return "influencer";
  if (normalized.includes("ctv") || normalized.includes("ott")) return "ctv";
  if (normalized.includes("tv") || normalized.includes("television")) return "television";
  if (normalized.includes("radio") || normalized.includes("fm")) return "radio";
  if (normalized.includes("sport")) return "sports";
  if (normalized.includes("hyperlocal")) return "hyperlocal";
  if (normalized.includes("btl") || normalized.includes("event") || normalized.includes("activation")) {
    return "btl";
  }
  if (normalized.includes("pr")) return "digital-pr";
  if (normalized.includes("digital")) return "digital";
  return "outdoor";
}

function buildLocationObject(geography = [], metadata = {}) {
  const geoList = Array.isArray(geography) ? geography.filter(Boolean) : [];
  const metaLoc =
    metadata?.location && typeof metadata.location === "object" ? metadata.location : {};
  const city = metaLoc.city || geoList[0] || "National";
  const state = metaLoc.state || "";
  const region = metaLoc.region || (geoList.length > 1 ? geoList[1] : "India");
  const display =
    metaLoc.display ||
    (geoList.length > 0 ? geoList.slice(0, 2).join(" • ") : "National");

  return { city, state, region, display };
}

/**
 * Maps a published operational listing row from Supabase `public.listings`
 * into the schema expected by `MarketplaceCard`, `filterMarketplaceListings`,
 * and `ListingDetailDrawer`.
 */
export function adaptOperationalListingToMarketplaceCard(row) {
  if (!row || typeof row !== "object" || row.state !== "published") {
    return null;
  }

  const meta =
    row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? row.metadata
      : {};
  const categoryId = resolveMarketplaceCategoryId(row.media_type, meta);
  const categoryObj = MARKETPLACE_CATEGORIES.find((c) => c.id === categoryId);
  const categoryLabel = categoryObj?.name || row.media_type || "Media";
  const formats = Array.isArray(row.formats) && row.formats.length > 0
    ? row.formats
    : ["Standard Placement"];
  const languages = Array.isArray(row.language) && row.language.length > 0
    ? row.language
    : ["English"];
  const nicheTags = Array.isArray(row.niche_tags) ? row.niche_tags : [];
  const targetGroups =
    Array.isArray(meta.target_groups) && meta.target_groups.length > 0
      ? meta.target_groups
      : nicheTags;
  const packages = Array.isArray(meta.pricing_packages) ? meta.pricing_packages : [];
  const rateCardItems =
    packages.length > 0
      ? packages.map((pkg) => ({
          option: pkg.name || formats[0],
          specs: pkg.specs || row.specs || "Standard placement",
          estimatedReach: pkg.estimatedReach || row.visibility_metric || "Audited",
          price: Number(pkg.price || row.raw_price || 0),
          unit: pkg.unit || "per campaign",
        }))
      : formats.map((fmt) => ({
          option: fmt,
          specs: row.specs || "Standard placement",
          estimatedReach: row.visibility_metric || "Audited",
          price: Number(row.raw_price || 0),
          unit: "per placement",
        }));

  const rawPrice = Number(row.raw_price);
  const startingSpend = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;
  const primaryOption =
    (typeof meta.subcategory === "string" && meta.subcategory.trim()) ||
    formats[0] ||
    categoryLabel;
  const titleStr = String(row.title || "Media Listing");
  const initials = titleStr
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("") || "OTZ";

  const updatedDate = row.updated_at || row.created_at || new Date().toISOString();
  const updatedLabel = (() => {
    try {
      return `Updated ${new Date(updatedDate).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
      })}`;
    } catch {
      return "Recently Updated";
    }
  })();

  const photos = Array.isArray(meta.uploaded_photos) ? meta.uploaded_photos : [];
  const firstPhotoUrl =
    row.image_url ||
    photos.find((p) => typeof p?.url === "string" && p.url.trim())?.url ||
    "";

  return {
    id: String(row.id),
    title: titleStr,
    subtitle:
      (typeof meta.subtitle === "string" && meta.subtitle.trim()) ||
      row.parent_network ||
      row.owner_company ||
      categoryLabel,
    publisher: row.owner_company || row.parent_network || "OTZ Verified Partner",
    categoryId,
    categoryLabel,
    badgeTag: `${categoryLabel.toUpperCase()} • ${row.reach_source || "VERIFIED"}`,
    primaryOption,
    categoryOptions: Array.from(new Set([primaryOption, ...formats, ...nicheTags].filter(Boolean))),
    formats,
    contextualTags: Array.from(
      new Set([
        ...(Array.isArray(meta.contextual_tags) ? meta.contextual_tags : []),
        row.parent_network,
        primaryOption,
      ].filter(Boolean))
    ),
    languages,
    location: buildLocationObject(row.geography, meta),
    targetGroups,
    audienceMetricLabel: String(row.reach_source || "AUDITED REACH").toUpperCase(),
    audienceMetricValue: row.visibility_metric || "Verified Reach",
    popularityScore: meta.vendor_submission_id || row.vendor_submission_id ? 92 : 80,
    topSearched: Boolean(row.verified),
    isVerified: Boolean(row.verified),
    isSponsored: false,
    isFeatured: Boolean(row.verified && row.vendor_submission_id),
    updatedAt: String(updatedDate).slice(0, 10),
    updatedLabel,
    rateCardStatus: startingSpend ? "available" : "on_request",
    startingSpend,
    priceBand: row.price_band || "",
    coverImage: firstPhotoUrl,
    logo: firstPhotoUrl,
    logoInitials: initials,
    description:
      (typeof meta.description === "string" && meta.description.trim()) ||
      row.specs ||
      `${titleStr} advertising inventory by ${row.owner_company || row.parent_network || "OTZ Partner"}.`,
    specsSummary: row.specs || "Full technical placement specifications available on request.",
    rateCardUpdatedAt: String(updatedDate).slice(0, 10),
    rateCardItems,
    isOperationalListing: true,
    vendorSubmissionId: row.vendor_submission_id || meta.vendor_submission_id || null,
  };
}

/**
 * Merges live published Supabase listings with static catalog items, ensuring
 * vendor-submitted published listings appear in `/marketplace` without duplicating IDs.
 */
export function mergeMarketplaceListings(staticListings = [], operationalRows = []) {
  const seenIds = new Set(staticListings.map((item) => String(item.id)));
  const adapted = [];

  for (const row of operationalRows || []) {
    if (!row || row.state !== "published") continue;
    // Prioritize newly onboarded vendor listings & custom operational listings without colliding with static IDs
    const card = adaptOperationalListingToMarketplaceCard(row);
    if (!card || seenIds.has(card.id)) continue;
    seenIds.add(card.id);
    adapted.push(card);
  }

  return [...adapted, ...staticListings];
}

/**
 * Maps a published operational listing row (`newspaper` or `magazine`) into the
 * publication schema expected by `PublicationCardFlip`, `/marketplace/newspaper`,
 * and `/marketplace/magazine`.
 */
export function adaptOperationalListingToPublicationCard(row, targetType = "newspaper") {
  if (!row || typeof row !== "object" || row.state !== "published") {
    return null;
  }

  const meta =
    row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? row.metadata
      : {};
  const categoryId = resolveMarketplaceCategoryId(row.media_type, meta);
  if (categoryId !== targetType) {
    return null;
  }

  const numericReach = Number(String(row.visibility_metric || "").replace(/[^\d]/g, ""));
  const rawPrice = Number(row.raw_price);
  const formats = Array.isArray(row.formats) && row.formats.length > 0
    ? row.formats
    : ["Full Page", "Half Page"];
  const languages = Array.isArray(row.language) && row.language.length > 0
    ? row.language
    : ["English"];
  const nicheTags = Array.isArray(row.niche_tags) ? row.niche_tags : [];
  const catSpecs = meta.category_specs && typeof meta.category_specs === "object" ? meta.category_specs : {};
  const loc = buildLocationObject(row.geography, meta);
  const photos = Array.isArray(meta.uploaded_photos) ? meta.uploaded_photos : [];
  const firstPhotoUrl =
    row.image_url ||
    photos.find((p) => typeof p?.url === "string" && p.url.trim())?.url ||
    "";

  return {
    id: String(row.id),
    name: String(row.title || "Media Publication"),
    category: catSpecs.category || nicheTags[0] || (targetType === "newspaper" ? "News" : "Business"),
    publication: row.parent_network || row.owner_company || row.title,
    editionType: catSpecs.editionType || "Main Edition",
    audienceReach: Number.isFinite(numericReach) && numericReach > 0 ? numericReach : 100000,
    minimumSpend: Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : 50000,
    location: loc,
    languages,
    frequency: catSpecs.frequency || (targetType === "newspaper" ? "Daily" : "Monthly"),
    adOptions: formats,
    targetGroups: Array.isArray(meta.target_groups) && meta.target_groups.length > 0 ? meta.target_groups : nicheTags,
    coverImage: firstPhotoUrl,
    image: firstPhotoUrl,
    imageUrl: firstPhotoUrl,
    publicationImage: firstPhotoUrl,
    logo: firstPhotoUrl,
    thumbnail: firstPhotoUrl,
    description:
      (typeof meta.description === "string" && meta.description.trim()) ||
      row.specs ||
      `${row.title} inventory published via OTZ Verified Network.`,
    isFeatured: Boolean(row.verified),
    isOperationalListing: true,
    detailHrefOverride: `/listings/${row.id}`,
  };
}

export function mergePublicationListings(staticPublications = [], operationalRows = [], targetType = "newspaper") {
  const staticIds = new Set(staticPublications.map((item) => String(item.id)));
  const adapted = [];

  for (const row of operationalRows || []) {
    const pub = adaptOperationalListingToPublicationCard(row, targetType);
    if (!pub || staticIds.has(pub.id)) continue;
    adapted.push(pub);
  }

  return [...adapted, ...staticPublications];
}
