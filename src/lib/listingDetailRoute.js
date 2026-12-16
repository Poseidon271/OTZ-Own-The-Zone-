/**
 * Canonical detail-route and media-type label resolvers shared across
 * Marketplace cards, Publication cards, and the Media Cart.
 */

export function resolveListingDetailHref(item) {
  if (!item || typeof item !== "object") {
    return "/marketplace";
  }

  if (typeof item.detailHrefOverride === "string" && item.detailHrefOverride.trim()) {
    return item.detailHrefOverride.trim();
  }

  const cleanId =
    typeof item.id === "string" || typeof item.id === "number"
      ? String(item.id).trim()
      : "";
  if (!cleanId) {
    return "/marketplace";
  }

  const encodedId = encodeURIComponent(cleanId);
  const lowerId = cleanId.toLowerCase();

  // Canonical publication prefixes always resolve to their dedicated publication pages
  if (lowerId.startsWith("news-") || lowerId.startsWith("np-")) {
    return `/marketplace/newspaper/${encodedId}`;
  }
  if (lowerId.startsWith("mag-")) {
    return `/marketplace/magazine/${encodedId}`;
  }

  // Marketplace catalog (mkt-*), digital/outdoor static prefixes, legacy AD-*, and DB UUIDs
  // resolve through the universal /listings/[id] detail route.
  if (
    lowerId.startsWith("mkt-") ||
    lowerId.startsWith("ad-") ||
    lowerId.startsWith("digital-") ||
    lowerId.startsWith("outdoor-") ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId)
  ) {
    return `/listings/${encodedId}`;
  }

  // Unprefixed fallback: only route to newspaper/magazine subroutes when type explicitly matches
  const typeHint = [item.mediaType, item.subCategory, item.category, item.categoryId]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (typeHint.includes("newspaper")) {
    return `/marketplace/newspaper/${encodedId}`;
  }
  if (typeHint.includes("magazine")) {
    return `/marketplace/magazine/${encodedId}`;
  }

  return `/listings/${encodedId}`;
}

export function resolveCanonicalListingTypeLabel(item) {
  if (!item || typeof item !== "object") return "Media";

  const cleanId = typeof item.id === "string" ? item.id.trim().toLowerCase() : "";
  if (cleanId.startsWith("news-") || cleanId.startsWith("np-")) return "Newspaper";
  if (cleanId.startsWith("mag-")) return "Magazine";

  const explicitType =
    (typeof item.mediaType === "string" && item.mediaType.trim()) ||
    (typeof item.category === "string" && item.category.trim()) ||
    (typeof item.subCategory === "string" && item.subCategory.trim());

  if (explicitType) return explicitType;
  return "Media";
}
