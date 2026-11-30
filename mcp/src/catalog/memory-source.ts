import type { CatalogSource } from "./source.js";
import type { CatalogItem, CatalogItemSummary, CatalogPage, CatalogQuery, CertScheme, Region } from "./types.js";

const REGION_SCHEMES: Record<Region, CertScheme[]> = {
  US: ["FCC"],
  CA: ["ISED"],
  EU: ["CE"],
};

export function toSummary(item: CatalogItem): CatalogItemSummary {
  const { id, kind, mpn, manufacturer, name, category, description, certifications } = item;
  return { id, kind, mpn, manufacturer, name, category, description, certifications };
}

function haystack(item: CatalogItem): string {
  return [item.id, item.mpn, item.manufacturer, item.name, item.category, item.description, ...item.interfaces]
    .join(" ")
    .toLowerCase();
}

/** In-memory CatalogSource. Used for the fixture and in tests. */
export function createMemoryCatalog(items: CatalogItem[]): CatalogSource {
  const byId = new Map(items.map((i) => [i.id, i]));
  return {
    async get(id) {
      return byId.get(id) ?? null;
    },
    async search(q: CatalogQuery): Promise<CatalogPage> {
      const limit = Math.min(Math.max(q.limit ?? 10, 1), 50);
      const offset = q.cursor ? Number.parseInt(q.cursor, 10) || 0 : 0;
      const tokens = (q.text ?? "").toLowerCase().split(/\s+/).filter(Boolean);

      const scored: { item: CatalogItem; score: number }[] = [];
      for (const item of items) {
        if (q.kind && item.kind !== q.kind) continue;
        if (q.category && !item.category.startsWith(q.category)) continue;
        if (q.certified && !item.certifications.some((c) => c.status === "verified")) continue;
        if (q.region) {
          const schemes = REGION_SCHEMES[q.region];
          if (!item.certifications.some((c) => c.status === "verified" && schemes.includes(c.scheme))) continue;
        }
        let score = 1;
        if (tokens.length) {
          const h = haystack(item);
          const hits = tokens.filter((t) => h.includes(t)).length;
          if (hits === 0) continue;
          score = hits / tokens.length + (item.mpn.toLowerCase() === tokens.join(" ") ? 1 : 0);
        }
        scored.push({ item, score });
      }
      scored.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));
      const page = scored.slice(offset, offset + limit).map((s) => toSummary(s.item));
      const next = offset + limit < scored.length ? String(offset + limit) : undefined;
      return next ? { items: page, nextCursor: next } : { items: page };
    },
  };
}
