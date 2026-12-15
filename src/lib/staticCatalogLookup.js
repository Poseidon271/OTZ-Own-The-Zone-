import fs from "node:fs";
import path from "node:path";
import { MARKETPLACE_LISTINGS } from "@/data/marketplaceListings";

function loadJsonCatalog(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const newspapers = loadJsonCatalog(path.join(process.cwd(), "src", "data", "newspapers.json"));
const magazines = loadJsonCatalog(path.join(process.cwd(), "src", "data", "magazines.json"));

const STATIC_CATALOG_BY_ID = new Map();

function registerCatalogEntries(entries, { isPublication = false } = {}) {
  if (!Array.isArray(entries)) return;
  for (const item of entries) {
    const id = typeof item?.id === "string" ? item.id.trim() : "";
    if (!id) continue;

    const basePrice = Number(isPublication ? item.minimumSpend : item.startingSpend);
    const safeBasePrice = Number.isFinite(basePrice) && basePrice > 0 ? basePrice : 0;

    const rawStatus = typeof item.rateCardStatus === "string"
      ? item.rateCardStatus.trim().toLowerCase()
      : "";
    const rateCardStatus = rawStatus || (safeBasePrice > 0 ? "available" : "on_request");

    const variantPrices = new Map();
    const rateList = isPublication ? item.advertisingRates : item.rateCardItems;
    if (Array.isArray(rateList)) {
      for (const rate of rateList) {
        const opt = typeof rate?.option === "string" ? rate.option.trim() : "";
        const price = Number(rate?.price);
        if (opt && Number.isFinite(price) && price > 0) {
          variantPrices.set(opt, price);
        }
      }
    }

    STATIC_CATALOG_BY_ID.set(id, {
      id,
      title: String(item.title || item.name || item.publicationName || id).trim(),
      rateCardStatus,
      basePrice: safeBasePrice,
      variantPrices,
    });
  }
}

registerCatalogEntries(MARKETPLACE_LISTINGS, { isPublication: false });
registerCatalogEntries(newspapers, { isPublication: true });
registerCatalogEntries(magazines, { isPublication: true });

export function getStaticCatalogListing(id, specs = "") {
  if (typeof id !== "string") return null;
  const cleanId = id.trim();
  if (!cleanId) return null;
  const entry = STATIC_CATALOG_BY_ID.get(cleanId);
  if (!entry) return null;

  const cleanSpecs = typeof specs === "string" ? specs.trim() : "";
  const isAvailable = entry.rateCardStatus === "available";
  let resolvedPrice = 0;
  if (isAvailable) {
    if (cleanSpecs && entry.variantPrices.has(cleanSpecs)) {
      resolvedPrice = entry.variantPrices.get(cleanSpecs);
    } else {
      resolvedPrice = entry.basePrice;
    }
  }
  const rateConfirmed = isAvailable && resolvedPrice > 0;

  return {
    id: entry.id,
    title: entry.title,
    rateCardStatus: rateConfirmed ? "available" : entry.rateCardStatus,
    rateConfirmed,
    price: rateConfirmed ? resolvedPrice : 0,
  };
}
