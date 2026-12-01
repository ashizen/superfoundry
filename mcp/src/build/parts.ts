import type { CatalogItem, CatalogSource } from "../catalog/index.js";
import type { Range } from "../estimate/board.js";
import type { BuildRequestParams } from "./schema.js";

export const BUILD_MODEL_VERSION = "build-heuristic-2026-12";

export const r2 = (n: number) => Math.round(n * 100) / 100;
export const range = (low: number, high: number, mid = (low + high) / 2): Range => ({ low: r2(low), mid: r2(mid), high: r2(high) });
export const scale = (r: Range, k: number): Range => range(r.low * k, r.high * k, r.mid * k);
export const add = (...rs: Range[]): Range =>
  rs.reduce((a, b) => ({ low: r2(a.low + b.low), mid: r2(a.mid + b.mid), high: r2(a.high + b.high) }), { low: 0, mid: 0, high: 0 });

/** Rough single-piece prices by category: [loose part, dev board or breakout]. Hand-set from distributor listings, late 2026. */
const PRICE_BY_CATEGORY: { match: RegExp; part: [number, number]; breakout: [number, number] }[] = [
  { match: /wifi|ble|lora|thread|zigbee|cellular/, part: [3, 8], breakout: [8, 22] },
  { match: /gnss|gps/, part: [8, 20], breakout: [15, 40] },
  { match: /^mcu|microcontroller/, part: [1, 5], breakout: [4, 14] },
  { match: /^sensor/, part: [2, 12], breakout: [6, 25] },
  { match: /^power/, part: [1, 5], breakout: [5, 15] },
  { match: /^audio/, part: [1, 5], breakout: [5, 15] },
  { match: /display/, part: [4, 15], breakout: [8, 25] },
];
const DEFAULT_PRICE = { part: [1, 10] as [number, number], breakout: [5, 20] as [number, number] };

const EXTRA_PRICE: Record<string, [number, number]> = {
  speaker: [2, 8],
  battery: [6, 15],
  display: [8, 25],
  button: [0.3, 2],
  cable: [3, 8],
  power_adapter: [8, 20],
  hardware: [1, 5],
  other: [2, 15],
};

export function hasRadio(item: CatalogItem): boolean {
  return (item.specs?.radios?.length ?? 0) > 0 || /wifi|ble|lora|thread|zigbee|cellular|802\.15/.test(item.category);
}

export interface ResolvedPart {
  item: CatalogItem;
  qtyPerUnit: number;
  radio: boolean;
  /** Price of one loose part (for a board partner). */
  partPrice: Range;
  /** Price of one dev board or breakout carrying the part (off-the-shelf tier). */
  breakoutPrice: Range;
  priceSource: "catalog_stock" | "category_heuristic";
}

export interface ResolvedExtra {
  name: string;
  qtyPerUnit: number;
  kind: string;
  price: Range;
  priceSource: "agent" | "category_heuristic";
}

export interface ResolvedRequest {
  parts: ResolvedPart[];
  extras: ResolvedExtra[];
  unknownIds: string[];
}

export async function resolveParts(catalog: CatalogSource, req: Pick<BuildRequestParams, "parts" | "extras">): Promise<ResolvedRequest> {
  const parts: ResolvedPart[] = [];
  const unknownIds: string[] = [];
  for (const line of req.parts) {
    const item = await catalog.get(line.id);
    if (!item) {
      unknownIds.push(line.id);
      continue;
    }
    const band = PRICE_BY_CATEGORY.find((b) => b.match.test(item.category)) ?? DEFAULT_PRICE;
    const stock = item.stock?.filter((s) => s.qty > 0).map((s) => s.unitPriceUsd) ?? [];
    const partPrice = stock.length ? range(Math.min(...stock), Math.max(...stock) * 1.2) : range(...band.part);
    parts.push({
      item,
      qtyPerUnit: line.qtyPerUnit,
      radio: hasRadio(item),
      partPrice,
      breakoutPrice: range(...band.breakout),
      priceSource: stock.length ? "catalog_stock" : "category_heuristic",
    });
  }
  const extras: ResolvedExtra[] = (req.extras ?? []).map((e) => ({
    name: e.name,
    qtyPerUnit: e.qtyPerUnit,
    kind: e.kind,
    price: e.unitCostUsd !== undefined ? range(e.unitCostUsd * 0.9, e.unitCostUsd * 1.15, e.unitCostUsd) : range(...(EXTRA_PRICE[e.kind] ?? EXTRA_PRICE.other)),
    priceSource: e.unitCostUsd !== undefined ? "agent" : "category_heuristic",
  }));
  return { parts, extras, unknownIds };
}

/** A request that is well-formed but can't be served as asked (HTTP 422). */
export class RequestError extends Error {}

export function unknownIdsError(ids: string[]): Error {
  return new RequestError(`Not in the catalog: ${ids.join(", ")}. Use search_catalog to find ids, or send the part as an "extras" line.`);
}

export function defaultAssembler(req: Pick<BuildRequestParams, "mode" | "assembledBy">): "self" | "partner" {
  return req.assembledBy ?? (req.mode === "prototype" ? "self" : "partner");
}
