import newspapersData from "@/data/newspapers.json";
import { resolvePublicationMedia } from "@/lib/publicationMediaResolver";

function normalizeNewspaper(item) {
  if (!item) return null;
  const media = resolvePublicationMedia(item, "newspaper");
  return {
    ...item,
    coverImage: media.coverImage,
    image: media.coverImage,
    imageUrl: media.coverImage,
    publicationImage: media.coverImage,
    logo: media.logo,
    thumbnail: media.thumbnail,
  };
}

export function getAllNewspapers() {
  return newspapersData.map(normalizeNewspaper);
}

export function getNewspaperById(id) {
  if (!id) return null;
  const cleanId = String(id).trim();
  const npAlias = cleanId.startsWith("np-") ? `news-${cleanId.slice(3)}` : null;
  const item = newspapersData.find(
    (news) =>
      news.id === cleanId ||
      news.id === `news-${cleanId}` ||
      (npAlias && news.id === npAlias)
  );
  return normalizeNewspaper(item);
}

export function formatIndianCurrency(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return "₹0";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatAudienceReach(count) {
  if (count === undefined || count === null || isNaN(count)) return "0";
  return new Intl.NumberFormat("en-IN").format(count);
}
