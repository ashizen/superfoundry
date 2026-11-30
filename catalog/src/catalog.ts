import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  CatalogItem,
  CatalogItemSummary,
  CatalogSource,
  CertScheme,
  Region,
  SearchQuery,
  SearchResult,
} from "./types.js";

export const REGION_SCHEME: Record<Region, CertScheme> = { US: "FCC", CA: "ISED", EU: "CE" };

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** Finds catalog/data/items whether running from src/ (tsx) or dist/src/ (compiled). */
export function defaultDataDir(): string {
  if (process.env.FOUNDRY_CATALOG_DATA_DIR) return resolve(process.env.FOUNDRY_CATALOG_DATA_DIR);
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    const candidate = join(dir, "data", "items");
    if (existsSync(candidate)) return candidate;
    dir = dirname(dir);
  }
  throw new Error("Foundry Catalog: data/items directory not found; set FOUNDRY_CATALOG_DATA_DIR");
}

/** Reads every *.json record in a directory, sorted by id. */
export function loadItems(dataDir: string = defaultDataDir()): CatalogItem[] {
  const files = readdirSync(dataDir).filter((f) => f.endsWith(".json")).sort();
  const items = files.map((f) => {
    try {
      return JSON.parse(readFileSync(join(dataDir, f), "utf8")) as CatalogItem;
    } catch (err) {
      throw new Error(`Foundry Catalog: cannot parse ${f}: ${(err as Error).message}`);
    }
  });
  return items.sort((a, b) => a.id.localeCompare(b.id));
}

/** Regions where the item holds at least one registry-verified certification. */
export function certifiedRegions(item: CatalogItem): Region[] {
  return (Object.keys(REGION_SCHEME) as Region[]).filter((r) => isCertifiedFor(item, r));
}

/**
 * US and CA: true only when the FCC / ISED certification was checked against
 * the government registry (status "verified").
 * EU: CE has no central registry, so the test is a maker's Declaration of
 * Conformity on file (status "declared", which the schema requires to carry
 * the DoC url).
 */
export function isCertifiedFor(item: CatalogItem, region: Region): boolean {
  const scheme = REGION_SCHEME[region];
  const ok = region === "EU" ? "declared" : "verified";
  return item.certifications.some((c) => c.scheme === scheme && c.status === ok);
}

export function summarize(item: CatalogItem): CatalogItemSummary {
  return {
    id: item.id,
    kind: item.kind,
    mpn: item.mpn,
    manufacturer: item.manufacturer,
    name: item.name,
    category: item.category,
    description: item.description,
    interfaces: item.interfaces,
    certifiedRegions: certifiedRegions(item),
    certifications: item.certifications.map(({ scheme, id, status }) => ({ scheme, id, status })),
  };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Relevance score for a free-text query; 0 means no match. */
export function scoreText(item: CatalogItem, text: string): number {
  const terms = norm(text).split(" ").filter(Boolean);
  if (terms.length === 0) return 1;
  const mpn = compact(item.mpn);
  const fields: [string, number][] = [
    [norm(item.mpn), 6],
    [norm(item.name), 4],
    [norm(item.manufacturer), 3],
    [norm(item.category), 3],
    [norm((item.tags ?? []).join(" ")), 2],
    [norm((item.specs?.radios ?? []).join(" ")), 2],
    [norm(item.interfaces.join(" ")), 1],
    [norm(item.description), 1],
  ];
  let score = 0;
  for (const term of terms) {
    let best = 0;
    if (mpn === compact(term)) best = 20;
    else if (mpn.includes(compact(term)) && term.length >= 3) best = 8;
    for (const [field, weight] of fields) {
      if (field.split(" ").includes(term)) best = Math.max(best, weight * 2);
      else if (field.includes(term)) best = Math.max(best, weight);
    }
    if (best === 0) return 0; // every term must match somewhere
    score += best;
  }
  // Whole-phrase bonuses so "pico w" ranks Pico W above Pico 2 W.
  const phrase = norm(text);
  const slug = compact(item.id.split("/")[1] ?? "");
  if (slug === compact(text)) score += 15;
  else if (` ${norm(item.name)} `.includes(` ${phrase} `)) score += 8;
  return score;
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset })).toString("base64url");
}

function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  try {
    const { o } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    return Number.isInteger(o) && o >= 0 ? o : 0;
  } catch {
    return 0;
  }
}

const eqi = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function matches(item: CatalogItem, q: SearchQuery): boolean {
  if (q.kind && item.kind !== q.kind) return false;
  if (q.category && !eqi(item.category, q.category)) return false;
  if (q.manufacturer && !norm(item.manufacturer).includes(norm(q.manufacturer))) return false;
  if (q.interfaces?.length) {
    const have = item.interfaces.map((i) => i.toLowerCase());
    if (!q.interfaces.every((i) => have.includes(i.toLowerCase()))) return false;
  }
  if (q.radio) {
    const want = q.radio.toLowerCase();
    if (!(item.specs?.radios ?? []).some((r) => r.toLowerCase().startsWith(want))) return false;
  }
  if (q.certified !== undefined) {
    const certified = q.region
      ? isCertifiedFor(item, q.region)
      : certifiedRegions(item).length > 0;
    if (certified !== q.certified) return false;
  }
  return true;
}

export class Catalog implements CatalogSource {
  private readonly items: CatalogItem[];
  private readonly byId: Map<string, CatalogItem>;

  constructor(items: CatalogItem[]) {
    this.items = items;
    this.byId = new Map(items.map((i) => [i.id.toLowerCase(), i]));
  }

  /** All records, sorted by id. */
  all(): readonly CatalogItem[] {
    return this.items;
  }

  async get(id: string): Promise<CatalogItem | null> {
    return this.getSync(id);
  }

  getSync(id: string): CatalogItem | null {
    const hit = this.byId.get(id.toLowerCase());
    if (hit) return hit;
    // Allow lookup by exact MPN as a convenience for agents.
    return this.items.find((i) => compact(i.mpn) === compact(id)) ?? null;
  }

  async search(q: SearchQuery = {}): Promise<SearchResult> {
    return this.searchSync(q);
  }

  searchSync(q: SearchQuery = {}): SearchResult {
    const limit = Math.min(Math.max(q.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const offset = decodeCursor(q.cursor);
    const scored = this.items
      .filter((i) => matches(i, q))
      .map((i) => ({ i, s: q.text ? scoreText(i, q.text) : 1 }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.i.id.localeCompare(b.i.id));
    const page = scored.slice(offset, offset + limit).map((x) => summarize(x.i));
    const next = offset + limit < scored.length ? encodeCursor(offset + limit) : undefined;
    return { items: page, total: scored.length, ...(next ? { nextCursor: next } : {}) };
  }

  /** Items this item lists as pairings, resolved to records (unknown ids skipped). */
  pairingsOf(id: string): { item: CatalogItem; note: string }[] {
    const item = this.getSync(id);
    if (!item) return [];
    return item.pairings.flatMap((p) => {
      const other = this.getSync(p.id);
      return other ? [{ item: other, note: p.note }] : [];
    });
  }
}

export interface CreateCatalogOptions {
  dataDir?: string;
  items?: CatalogItem[];
}

let shared: Catalog | undefined;

/**
 * Returns a catalog backed by the bundled JSON records (cached), or by the
 * given directory or items.
 */
export function createCatalog(opts: CreateCatalogOptions = {}): Catalog {
  if (opts.items) return new Catalog(opts.items);
  if (opts.dataDir) return new Catalog(loadItems(opts.dataDir));
  shared ??= new Catalog(loadItems());
  return shared;
}
