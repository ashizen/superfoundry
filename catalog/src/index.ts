export * from "./types.js";
export {
  Catalog,
  createCatalog,
  loadItems,
  defaultDataDir,
  certifiedRegions,
  isCertifiedFor,
  summarize,
  REGION_SCHEME,
  type CreateCatalogOptions,
} from "./catalog.js";

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createCatalog, defaultDataDir } from "./catalog.js";
import type { SearchQuery } from "./types.js";

/** Search the bundled catalog. */
export const search = (q: SearchQuery = {}) => createCatalog().search(q);

/** Get one record by catalog id (or exact MPN) from the bundled catalog. */
export const get = (id: string) => createCatalog().get(id);

/** Absolute path to the JSON schema for one catalog record. */
export function schemaPath(): string {
  return join(dirname(dirname(defaultDataDir())), "schema", "catalog-item.schema.json");
}

/** The JSON schema (draft 2020-12) for one catalog record, parsed. */
export function catalogItemSchema(): Record<string, unknown> {
  return JSON.parse(readFileSync(schemaPath(), "utf8"));
}
