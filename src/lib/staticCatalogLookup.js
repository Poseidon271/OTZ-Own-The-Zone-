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

function registerCatalogEntries(entries) {
  if (!Array.isArray(entries)) return;
  for (const item of entries) {
    const id = typeof item?.id === "string" ? item.id.trim() : "";
    if (!id) continue;
    STATIC_CATALOG_BY_ID.set(id, {
      id,
      title: String(item.title || item.name || item.publicationName || id).trim(),
    });
  }
}

registerCatalogEntries(MARKETPLACE_LISTINGS);
registerCatalogEntries(newspapers);
registerCatalogEntries(magazines);

export function getStaticCatalogListing(id) {
  if (typeof id !== "string") return null;
  const cleanId = id.trim();
  if (!cleanId) return null;
  return STATIC_CATALOG_BY_ID.get(cleanId) || null;
}
