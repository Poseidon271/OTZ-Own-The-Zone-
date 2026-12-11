import magazinesData from "@/data/magazines.json";
import { resolvePublicationMedia } from "@/lib/publicationMediaResolver";

function normalizeMagazine(item) {
  if (!item) return null;
  const media = resolvePublicationMedia(item, "magazine");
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

export function getAllMagazines() {
  return magazinesData.map(normalizeMagazine);
}

export function getMagazineById(id) {
  if (!id) return null;
  const item = magazinesData.find((mag) => mag.id === id || mag.id === `mag-${id}`);
  return normalizeMagazine(item);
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
