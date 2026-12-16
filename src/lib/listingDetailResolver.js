import { getListingById, ListingsUnavailableError } from "@/lib/listingsRepository";
import { MARKETPLACE_LISTINGS, formatIndianCurrency } from "@/data/marketplaceListings";
import { getNewspaperById } from "@/lib/newspaperData";
import { getMagazineById } from "@/lib/magazineData";

function adaptMarketplaceListingToDetail(mkt) {
  if (!mkt || typeof mkt !== "object") return null;

  const hasApprovedRates =
    mkt.rateCardStatus === "available" && Number(mkt.startingSpend) > 0;
  const locationDisplay =
    mkt.location?.display ||
    [mkt.location?.city, mkt.location?.region].filter(Boolean).join(" • ") ||
    "National";

  const formats =
    Array.isArray(mkt.formats) && mkt.formats.length > 0
      ? mkt.formats
      : [mkt.primaryOption || "Standard Placement"];

  const languages =
    Array.isArray(mkt.languages) && mkt.languages.length > 0
      ? mkt.languages
      : ["English"];

  const reachMetric = [mkt.audienceMetricValue, mkt.audienceMetricLabel]
    .filter(Boolean)
    .join(" ")
    .trim();

  return {
    id: mkt.id,
    title: mkt.title,
    media_type: mkt.categoryLabel || mkt.categoryId || "Media",
    parent_network: mkt.subtitle || mkt.categoryLabel || "OTZ Partner Network",
    visibility_metric: reachMetric || "Verified Audience Reach",
    reach_source: "OTZ Verified Directory",
    reach_date: "2026",
    price_band: hasApprovedRates
      ? formatIndianCurrency(Number(mkt.startingSpend))
      : "On Request",
    raw_price: hasApprovedRates ? Number(mkt.startingSpend) : 0,
    formats,
    geography: [locationDisplay],
    language: languages,
    niche_tags: Array.isArray(mkt.targetGroups) ? mkt.targetGroups : [],
    image_url: mkt.coverImage || "",
    verified: Boolean(mkt.verified),
    specs: mkt.rateCardItems?.[0]?.option || mkt.primaryOption || formats[0],
    rateCardStatus: mkt.rateCardStatus || (hasApprovedRates ? "available" : "on_request"),
  };
}

/**
 * Resolves any listing ID for `/listings/[id]`:
 * 1. Canonical newspapers (`news-*`, `np-*`) -> redirect to `/marketplace/newspaper/[id]`
 * 2. Canonical magazines (`mag-*`) -> redirect to `/marketplace/magazine/[id]`
 * 3. Operational Supabase/FileDb listings (`AD-*`, UUIDs, etc.)
 * 4. Static `MARKETPLACE_LISTINGS` (`mkt-*`, `digital-*`, `outdoor-*`, etc.)
 */
export async function resolveListingDetailById(rawId) {
  const cleanId =
    typeof rawId === "string" || typeof rawId === "number"
      ? String(rawId).trim()
      : "";
  if (!cleanId) {
    return { kind: "not_found", listing: null };
  }

  const newspaper = getNewspaperById(cleanId);
  if (newspaper) {
    return {
      kind: "redirect",
      href: `/marketplace/newspaper/${encodeURIComponent(newspaper.id)}`,
    };
  }

  const magazine = getMagazineById(cleanId);
  if (magazine) {
    return {
      kind: "redirect",
      href: `/marketplace/magazine/${encodeURIComponent(magazine.id)}`,
    };
  }

  try {
    const operational = await getListingById(cleanId);
    if (operational) {
      return { kind: "listing", listing: operational };
    }
  } catch (err) {
    if (err instanceof ListingsUnavailableError || err?.status === 503) {
      return { kind: "unavailable", listing: null };
    }
    throw err;
  }

  const staticMatch = MARKETPLACE_LISTINGS.find((item) => item.id === cleanId);
  if (staticMatch) {
    return {
      kind: "listing",
      listing: adaptMarketplaceListingToDetail(staticMatch),
    };
  }

  return { kind: "not_found", listing: null };
}
