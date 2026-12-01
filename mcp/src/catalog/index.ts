import { FIXTURE_ITEMS } from "./fixture-data.js";
import { createMemoryCatalog } from "./memory-source.js";
import type { CatalogSource } from "./source.js";

export * from "./types.js";
export type { CatalogSource } from "./source.js";
export { createMemoryCatalog, toSummary, isCertifiedFor, certifiedRegions, REGION_SCHEME } from "./memory-source.js";
export { FIXTURE_ITEMS } from "./fixture-data.js";

/**
 * Default catalog. Swap for createCatalog() from /catalog once it lands;
 * it implements the same CatalogSource interface.
 */
export function createFixtureCatalog(): CatalogSource {
  return createMemoryCatalog(FIXTURE_ITEMS);
}
