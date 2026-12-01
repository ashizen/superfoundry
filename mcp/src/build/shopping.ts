import type { Range } from "../estimate/board.js";
import { add, BUILD_MODEL_VERSION, defaultAssembler, scale, type ResolvedRequest } from "./parts.js";
import type { ShoppingListParams } from "./schema.js";

export interface ShoppingLine {
  inCatalog: boolean;
  id?: string;
  name: string;
  mpn?: string;
  form: "dev board or breakout" | "loose part" | "extra";
  qtyPerUnit: number;
  totalQty: number;
  unitPrice: Range;
  lineTotal: Range;
  priceSource: string;
  buyFrom: string[];
  /** Who receives it: the person, or the board partner who places it. */
  shipTo: "you" | "board partner";
  certification: string;
  links: { title: string; url: string }[];
}

export interface ShoppingList {
  kind: "shopping_list";
  modelVersion: string;
  tier: ShoppingListParams["tier"];
  mode: ShoppingListParams["mode"];
  units: number;
  lines: ShoppingLine[];
  total: Range;
  notInCatalog: string[];
  notes: string[];
}

const DISTRIBUTORS = ["Digi-Key", "Mouser", "LCSC"];

export function makeShoppingList(req: ShoppingListParams, resolved: ResolvedRequest): ShoppingList {
  const offShelf = req.tier === "off_the_shelf";
  const self = defaultAssembler(req) === "self";
  const lines: ShoppingLine[] = resolved.parts.map((p) => {
    const unitPrice = offShelf ? p.breakoutPrice : p.partPrice;
    const regulated = p.item.certifications.filter((c) => c.scheme !== "CE");
    const certification = !p.radio
      ? "No radio; no radio certification needed."
      : regulated.length === 0
        ? "Radio with no grant on file. Prefer a pre-certified module."
        : regulated.map((c) => `${c.scheme} ${c.id}: ${c.status === "verified" ? "registry-verified" : c.status === "mismatch" ? "NOT confirmed by the registry" : "vendor-claimed, not yet verified"}`).join("; ");
    const toPerson = offShelf || (req.mode === "prototype" && self && p.radio);
    return {
      inCatalog: true,
      id: p.item.id,
      name: offShelf ? `${p.item.name} (on a dev board or breakout)` : p.item.name,
      mpn: p.item.mpn,
      form: offShelf ? "dev board or breakout" : "loose part",
      qtyPerUnit: p.qtyPerUnit,
      totalQty: p.qtyPerUnit * req.units,
      unitPrice,
      lineTotal: scale(unitPrice, p.qtyPerUnit * req.units),
      priceSource: p.priceSource === "catalog_stock" ? "catalog stock prices" : "category estimate",
      buyFrom: p.item.stock?.length ? [...new Set(p.item.stock.map((s) => s.distributor))] : DISTRIBUTORS,
      shipTo: toPerson ? "you" : "board partner",
      certification,
      links: [
        ...(p.item.datasheetUrl ? [{ title: "Datasheet", url: p.item.datasheetUrl }] : []),
        ...p.item.referenceDesigns.slice(0, 2),
        ...p.item.firmware.slice(0, 2),
      ],
    };
  });
  for (const e of resolved.extras) {
    lines.push({
      inCatalog: false,
      name: e.name,
      form: "extra",
      qtyPerUnit: e.qtyPerUnit,
      totalQty: e.qtyPerUnit * req.units,
      unitPrice: e.price,
      lineTotal: scale(e.price, e.qtyPerUnit * req.units),
      priceSource: e.priceSource === "agent" ? "price from your agent" : "category estimate",
      buyFrom: DISTRIBUTORS,
      shipTo: "you",
      certification: e.kind === "power_adapter" ? "Use a safety-certified adapter (UL, CSA or CE marked)." : "Not a certified catalog part.",
      links: [],
    });
  }
  const notes = [
    "Prices are single-piece estimates, before shipping and tax.",
    ...(offShelf ? ["Off-the-shelf: buy each part already mounted on a dev board or breakout, so no fine soldering is needed."] : []),
    ...(req.mode === "prototype"
      ? ["Buy these yourself, in your own name. The gateway does not send a box of parts, because a curated set looks like a kit under FCC rules."]
      : []),
  ];
  return {
    kind: "shopping_list",
    modelVersion: BUILD_MODEL_VERSION,
    tier: req.tier,
    mode: req.mode,
    units: req.units,
    lines,
    total: add(...lines.map((l) => l.lineTotal)),
    notInCatalog: resolved.extras.map((e) => e.name),
    notes,
  };
}
