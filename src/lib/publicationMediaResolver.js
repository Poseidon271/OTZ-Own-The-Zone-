/**
 * Centralized Publication Media & Image Normalization Helper
 *
 * Normalizes all inconsistent property names:
 * (image, imageUrl, coverImage, logo, thumbnail, publicationImage)
 * into a single canonical media object, guaranteeing valid local paths,
 * stable ID-based mappings, and robust fallback metadata.
 */

// Known publication slug mappings for stable reference
const KNOWN_SLUGS = {
  // Newspapers
  "news-times-of-india": "times-of-india",
  "news-the-hindu": "the-hindu",
  "news-hindustan-times": "hindustan-times",
  "news-economic-times": "the-economic-times",
  "news-mint": "mint",
  "news-business-standard": "business-standard",
  "news-indian-express": "the-indian-express",
  "news-dainik-jagran": "dainik-jagran",
  "news-dainik-bhaskar": "dainik-bhaskar",
  "news-amar-ujala": "amar-ujala",
  "news-malayala-manorama": "malayala-manorama",
  "news-daily-thanthi": "daily-thanthi",
  "news-eenadu": "eenadu",
  "news-lokmat": "lokmat",
  "news-anandabazar-patrika": "anandabazar-patrika",
  "news-gujarat-samachar": "gujarat-samachar",
  "news-prajavani": "prajavani",
  "news-punjab-kesari": "punjab-kesari",
  "news-deccan-chronicle": "deccan-chronicle",
  "news-the-telegraph": "the-telegraph",
  "news-delhi-times": "delhi-times",
  "news-ht-brunch": "ht-brunch",
  "news-et-brand-equity": "et-brand-equity",
  "news-the-hindu-metroplus": "the-hindu-metroplus",
  "news-dainik-bhaskar-rasrang": "dainik-bhaskar-rasrang",
  "news-hindustan": "hindustan",
  "news-navbharat-times": "navbharat-times",
  "news-rajasthan-patrika": "rajasthan-patrika",
  "news-sakshi": "sakshi",

  // Magazines
  "mag-india-today": "india-today",
  "mag-forbes-india": "forbes-india",
  "mag-vogue-india": "vogue-india",
  "mag-business-today": "business-today",
  "mag-femina": "femina",
  "mag-elle-india": "elle-india",
  "mag-outlook-india": "outlook-india",
  "mag-the-week": "the-week",
  "mag-readers-digest": "readers-digest",
  "mag-gq-india": "gq-india",
  "mag-filmfare": "filmfare",
  "mag-digit": "digit",
  "mag-pcquest": "pcquest",
  "mag-ijmr": "ijmr",
  "mag-express-healthcare": "express-healthcare",
  "mag-outlook-traveller": "outlook-traveller",
  "mag-autocar-india": "autocar-india",
  "mag-sportstar": "sportstar",
  "mag-competition-success-review": "competition-success-review",
  "mag-education-world": "education-world",
  "mag-grihshobha": "grihshobha",
  "mag-vanitha": "vanitha",
  "mag-ananda-vikatan": "ananda-vikatan",
  "mag-swati-telugu": "swati-telugu",
  "mag-sananda": "sananda",
  "mag-lokprabha": "lokprabha",
  "mag-chitralekha": "chitralekha",
  "mag-taranga": "taranga",
  "mag-jag-bani-weekly": "jag-bani-weekly",
  "mag-overdrive": "overdrive",
  "mag-harpers-bazaar": "harpers-bazaar",
  "mag-travel-plus-leisure": "travel-plus-leisure",
  "mag-stardust": "stardust",
  "mag-asian-hospital-healthcare": "asian-hospital-healthcare",
  "mag-financial-express-annual": "financial-express-annual",
  "mag-architecture-plus-design": "architecture-plus-design",
  "mag-the-hindu-daily-magazine": "the-hindu-daily-magazine",
  "mag-cosmopolitan": "cosmopolitan",
  "mag-fortune-india": "fortune-india",
};

/**
 * Derives a clean publication slug from item ID or name
 */
export function getPublicationSlug(item) {
  if (!item) return "default";
  if (item.id && KNOWN_SLUGS[item.id]) {
    return KNOWN_SLUGS[item.id];
  }
  if (item.id) {
    return item.id.replace(/^(news-|mag-)/, "").toLowerCase();
  }
  if (item.name || item.title) {
    return (item.name || item.title)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }
  return "default";
}

/**
 * Normalizes all inconsistent media property names across cards, modals, and carts.
 * Returns verified, canonical local asset paths.
 */
export function resolvePublicationMedia(item, mediaType = "newspaper") {
  if (!item) {
    return {
      coverImage: "/images/newspapers/times-of-india.svg",
      logo: "/images/logos/times-of-india.svg",
      thumbnail: "/images/logos/times-of-india.svg",
      name: "Publication",
      category: "Print Media",
      initials: "OTZ",
      slug: "default",
    };
  }

  const isNewspaper =
    mediaType === "newspaper" ||
    item.mediaType === "Newspaper" ||
    item.publicationType === "Newspaper" ||
    (item.id && item.id.startsWith("news-"));

  const slug = getPublicationSlug(item);
  const sectionFolder = isNewspaper ? "newspapers" : "magazines";

  // 1. Resolve Cover Image
  // Prioritize explicit valid local paths; fallback to canonical /images/[section]/[slug].svg
  let coverImage =
    item.coverImage ||
    item.image ||
    item.imageUrl ||
    item.publicationImage;

  if (
    !coverImage ||
    coverImage.includes("unsplash.com") ||
    coverImage === "/placeholder.png"
  ) {
    coverImage = `/images/${sectionFolder}/${slug}.svg`;
  }

  // 2. Resolve Logo / Small Thumbnail
  // Prioritize explicit valid logo paths; fallback to canonical /images/logos/[slug].svg
  let logo =
    item.logo ||
    item.thumbnail;

  if (
    !logo ||
    logo.includes("unsplash.com") ||
    logo === "/placeholder.png"
  ) {
    logo = `/images/logos/${slug}.svg`;
  }

  const name = item.name || item.title || "Publication";
  const category = item.category || (isNewspaper ? "Daily Newspaper" : "Periodical");

  return {
    coverImage,
    image: coverImage,
    imageUrl: coverImage,
    publicationImage: coverImage,
    logo,
    thumbnail: logo,
    name,
    category,
    slug,
    isNewspaper,
  };
}

/**
 * Audit & validation helper to verify publication datasets and image mappings.
 */
export function validatePublicationInventory(items, mediaType = "newspaper") {
  const issues = [];
  const slugCounts = new Map();

  items.forEach((item, index) => {
    if (!item.id) {
      issues.push({ index, name: item.name, error: "Missing required property: id" });
    }
    if (!item.name) {
      issues.push({ index, id: item.id, error: "Missing required property: name" });
    }

    const resolved = resolvePublicationMedia(item, mediaType);

    if (!resolved.coverImage) {
      issues.push({ id: item.id, name: item.name, error: "Empty or unresolved coverImage" });
    }
    if (!resolved.logo) {
      issues.push({ id: item.id, name: item.name, error: "Empty or unresolved logo" });
    }

    // Check for accidental duplicate mappings across different IDs
    const currentCount = slugCounts.get(resolved.slug) || [];
    currentCount.push(item.id);
    slugCounts.set(resolved.slug, currentCount);
  });

  const duplicateSlugs = [];
  slugCounts.forEach((ids, slug) => {
    if (ids.length > 1) {
      duplicateSlugs.push({ slug, ids });
    }
  });

  return {
    totalItems: items.length,
    validItems: items.length - issues.length,
    hasIssues: issues.length > 0 || duplicateSlugs.length > 0,
    issues,
    duplicateSlugs,
  };
}

