import type { CatalogSource } from "./source.js";
import type { CatalogItem, CatalogItemSummary, CatalogPage, CatalogQuery, CertScheme, Region } from "./types.js";

/** Same rules as the /catalog library. */
export const REGION_SCHEME: Record<Region, CertScheme> = { US: "FCC", CA: "ISED", EU: "CE" };

/** US and CA need a registry-verified certification; EU (no registry) needs a CE declaration on file. */
export function isCertifiedFor(item: CatalogItem, region: Region): boolean {
  const ok = region === "EU" ? "declared" : "verified";
  return item.certifications.some((c) => c.scheme === REGION_SCHEME[region] && c.status === ok);
}

export function certifiedRegions(item: CatalogItem): Region[] {
  return (Object.keys(REGION_SCHEME) as Region[]).filter((r) => isCertifiedFor(item, r));
}

export function toSummary(item: CatalogItem): CatalogItemSummary {
  const { id, kind, mpn, manufacturer, name, category, description, interfaces } = item;
  return {
    id,
    kind,
    mpn,
    manufacturer,
    name,
    category,
    description,
    interfaces,
    certifiedRegions: certifiedRegions(item),
    certifications: item.certifications.map(({ scheme, id, status }) => ({ scheme, id, status })),
  };
}

function haystack(item: CatalogItem): string {
  return [item.id, item.mpn, item.manufacturer, item.name, item.category, item.description, ...(item.tags ?? []), ...item.interfaces]
    .join(" ")
    .toLowerCase();
}

/** In-memory CatalogSource used for the fixture and in tests. */
export function createMemoryCatalog(items: CatalogItem[]): CatalogSource {
  const byId = new Map(items.map((i) => [i.id.toLowerCase(), i]));
  return {
    async get(id) {
      return byId.get(id.toLowerCase()) ?? null;
    },
    async search(q: CatalogQuery): Promise<CatalogPage> {
      const limit = Math.min(Math.max(q.limit ?? 10, 1), 50);
      const offset = q.cursor ? Number.parseInt(q.cursor, 10) || 0 : 0;
      const tokens = (q.text ?? "").toLowerCase().split(/\s+/).filter(Boolean);

      const scored: { item: CatalogItem; score: number }[] = [];
      for (const item of items) {
        if (q.kind && item.kind !== q.kind) continue;
        if (q.category && item.category.toLowerCase() !== q.category.toLowerCase()) continue;
        if (q.manufacturer && !item.manufacturer.toLowerCase().includes(q.manufacturer.toLowerCase())) continue;
        if (q.interfaces?.length) {
          const have = item.interfaces.map((i) => i.toLowerCase());
          if (!q.interfaces.every((i) => have.includes(i.toLowerCase()))) continue;
        }
        if (q.radio) {
          const want = q.radio.toLowerCase();
          if (!(item.specs?.radios ?? []).some((r) => r.toLowerCase().startsWith(want))) continue;
        }
        if (q.certified !== undefined) {
          const certified = q.region ? isCertifiedFor(item, q.region) : certifiedRegions(item).length > 0;
          if (certified !== q.certified) continue;
        }
        let score = 1;
        if (tokens.length) {
          const h = haystack(item);
          const hits = tokens.filter((t) => h.includes(t)).length;
          if (hits === 0) continue;
          score = hits / tokens.length;
        }
        scored.push({ item, score });
      }
      scored.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));
      const page = scored.slice(offset, offset + limit).map((s) => toSummary(s.item));
      const next = offset + limit < scored.length ? String(offset + limit) : undefined;
      return { items: page, total: scored.length, ...(next ? { nextCursor: next } : {}) };
    },
  };
}
