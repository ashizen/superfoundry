import type { CatalogItem, CatalogPage, CatalogQuery } from "./types.js";

/** The read interface the /catalog package exports via createCatalog(). */
export interface CatalogSource {
  search(q: CatalogQuery): Promise<CatalogPage>;
  get(id: string): Promise<CatalogItem | null>;
}
