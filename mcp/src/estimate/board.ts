import { BoardEstimateInput, type BoardEstimateParams } from "./schema.js";

/**
 * Heuristic cost and lead-time model for bare PCBs, stencils and PCB assembly.
 *
 * The rates are hand-tuned to the published price patterns of budget online
 * PCB shops in late 2026. They are NOT quotes from any shop. Every output is a
 * range with a confidence level, and the result says so in several places so
 * an agent cannot mistake it for a firm price.
 */
export const MODEL_VERSION = "board-heuristic-2026-11";

export type Confidence = "low" | "medium" | "high";

export interface Range {
  low: number;
  mid: number;
  high: number;
}

export interface CostLine extends Range {
  item: string;
}

export interface DateRange {
  /** Typical case (about half of orders arrive by this date). */
  p50: string;
  /** Slow case (about 9 in 10 orders arrive by this date). */
  p90: string;
}

export interface BoardEstimate {
  kind: "estimate";
  isFirmQuote: false;
  modelVersion: string;
  currency: "USD";
  input: BoardEstimateParams;
  cost: {
    total: Range;
    perBoard: Range;
    lines: CostLine[];
    excludes: string[];
  };
  leadTime: {
    fabricationBusinessDays: [number, number];
    assemblyBusinessDays: [number, number] | null;
    shippingBusinessDays: [number, number];
    totalBusinessDays: { p50: number; p90: number };
    deliveryDate: DateRange;
  };
  confidence: Confidence;
  confidenceReasons: string[];
  assumptions: string[];
  disclaimer: string;
  firmQuote: { available: false; note: string };
}

const SETUP_BY_LAYERS: Record<number, number> = { 1: 4, 2: 5, 4: 15, 6: 40, 8: 80, 10: 120 };
const RATE_PER_CM2: Record<number, number> = { 1: 0.01, 2: 0.012, 4: 0.035, 6: 0.07, 8: 0.11, 10: 0.16 };
const FAB_DAYS: Record<number, [number, number]> = { 1: [2, 3], 2: [2, 4], 4: [3, 5], 6: [5, 7], 8: [6, 9], 10: [8, 12] };

const SHIP: Record<string, { express: { base: number; perKg: number; days: [number, number] }; economy: { base: number; perKg: number; days: [number, number] } }> = {
  US: { express: { base: 22, perKg: 9, days: [3, 6] }, economy: { base: 6, perKg: 6, days: [8, 18] } },
  CA: { express: { base: 24, perKg: 10, days: [3, 6] }, economy: { base: 7, perKg: 7, days: [10, 20] } },
  EU: { express: { base: 22, perKg: 9, days: [3, 6] }, economy: { base: 6, perKg: 6, days: [8, 18] } },
  UK: { express: { base: 22, perKg: 9, days: [3, 6] }, economy: { base: 6, perKg: 6, days: [8, 18] } },
  AU: { express: { base: 26, perKg: 11, days: [4, 7] }, economy: { base: 8, perKg: 8, days: [10, 22] } },
  OTHER: { express: { base: 30, perKg: 12, days: [4, 9] }, economy: { base: 9, perKg: 9, days: [12, 30] } },
};

const round2 = (n: number) => Math.round(n * 100) / 100;

function line(item: string, mid: number, lowF: number, highF: number): CostLine {
  return { item, low: round2(mid * lowF), mid: round2(mid), high: round2(mid * highF) };
}

function sum(lines: Range[]): Range {
  return {
    low: round2(lines.reduce((a, l) => a + l.low, 0)),
    mid: round2(lines.reduce((a, l) => a + l.mid, 0)),
    high: round2(lines.reduce((a, l) => a + l.high, 0)),
  };
}

/** Adds business days (Mon-Fri) to a date, in UTC. */
export function addBusinessDays(start: Date, days: number): Date {
  const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d;
}

/** Rough Lunar New Year window, when most Asian PCB shops close for 1-3 weeks. */
function overlapsNewYearShutdown(from: Date, to: Date): boolean {
  for (let y = from.getUTCFullYear(); y <= to.getUTCFullYear(); y++) {
    const s = Date.UTC(y, 0, 15);
    const e = Date.UTC(y, 1, 28);
    if (from.getTime() <= e && to.getTime() >= s) return true;
  }
  return false;
}

export function estimateBoard(rawInput: unknown, now: Date = new Date()): BoardEstimate {
  const p = BoardEstimateInput.parse(rawInput);
  const reasons: string[] = ["Heuristic model from public price patterns; no shop has quoted this exact job."];
  const assumptions: string[] = [];
  let confidence: Confidence = "medium";
  const lower = (why: string) => {
    confidence = "low";
    reasons.push(why);
  };

  const areaCm2 = (p.widthMm * p.heightMm) / 100;
  const totalAreaCm2 = areaCm2 * p.quantity;
  const volumeFactor = totalAreaCm2 > 50_000 ? 0.55 : totalAreaCm2 > 10_000 ? 0.7 : 1;
  const spreadHigh = p.layers >= 6 ? 1.8 : 1.45;

  // Bare boards
  let fabMid = SETUP_BY_LAYERS[p.layers] + RATE_PER_CM2[p.layers] * totalAreaCm2 * volumeFactor;
  // Small prototype runs have a price floor per order
  fabMid = Math.max(fabMid, p.layers <= 2 ? 4 : p.layers === 4 ? 12 : 35);
  if (p.finish === "ENIG") fabMid = fabMid * 1.25 + 12;
  if (p.finish === "HASL_LEAD_FREE") fabMid += 1.5;
  if (p.thicknessMm !== 1.6) fabMid += 3;
  if (p.solderMaskColor !== "green") fabMid += 2;
  if (p.speed === "fast") fabMid *= 1.6;
  const lines: CostLine[] = [line(`Bare PCB, ${p.layers}-layer, ${p.widthMm}x${p.heightMm} mm, qty ${p.quantity}`, fabMid, 0.8, spreadHigh)];

  if (p.stencil) lines.push(line("Solder paste stencil", 12, 0.7, 2));

  let assemblyDays: [number, number] | null = null;
  const excludes = ["Sales tax, VAT, import duties and tariffs", "Payment processing fees"];
  if (p.assembly) {
    const a = p.assembly;
    const setup = (a.sides === 2 ? 2 : 1) * 25;
    const feeder = a.uniqueParts * 1.5;
    const joints = p.quantity * (a.smtJointsPerBoard * 0.0017 + a.thtJointsPerBoard * 0.017 + 0.02);
    lines.push(line(`Assembly setup (${a.sides}-sided)`, setup, 0.3, 1.4));
    lines.push(line(`Part loading, ${a.uniqueParts} unique parts`, feeder, 0.2, 2));
    lines.push(line("Placement and soldering", joints, 0.8, 1.6));
    if (a.partsCostPerBoardUsd !== undefined) {
      const parts = a.partsCostPerBoardUsd * p.quantity * 1.03 + a.uniqueParts * 0.3;
      lines.push(line("Components (incl. ~3% attrition)", parts, 0.9, 1.35));
    } else {
      excludes.unshift("Component cost (no partsCostPerBoardUsd given)");
      lower("Component cost unknown, so the assembly total covers labour only.");
    }
    if (a.thtJointsPerBoard > 0) assumptions.push("Through-hole parts are hand-soldered.");
    assemblyDays = a.sides === 2 ? [3, 6] : [2, 5];
    assumptions.push("All parts are in stock at the assembler; out-of-stock parts can add 1 to 4 weeks.");
  }

  // Shipping, using ~0.3 g per cm² at 1.6 mm plus packaging
  const kg = (totalAreaCm2 * 0.3 * (p.thicknessMm / 1.6)) / 1000 + 0.2;
  const ship = SHIP[p.shipTo][p.shipping];
  lines.push(line(`Shipping, ${p.shipping}, to ${p.shipTo} (~${round2(kg)} kg)`, ship.base + ship.perKg * kg, 0.75, 1.5));

  const total = sum(lines);
  const perBoard = { low: round2(total.low / p.quantity), mid: round2(total.mid / p.quantity), high: round2(total.high / p.quantity) };

  // Lead time
  let fabDays: [number, number] = [...FAB_DAYS[p.layers]] as [number, number];
  if (p.finish === "ENIG") fabDays = [fabDays[0] + 1, fabDays[1] + 1];
  if (totalAreaCm2 > 50_000) fabDays = [fabDays[0] + 3, fabDays[1] + 5];
  else if (totalAreaCm2 > 10_000) fabDays = [fabDays[0] + 1, fabDays[1] + 2];
  if (p.speed === "fast") fabDays = [Math.max(1, fabDays[0] - 1), Math.max(2, Math.ceil(fabDays[1] / 2))];
  const shipDays = ship.days;
  const mid = (r: [number, number]) => Math.round((r[0] + r[1]) / 2);
  const p50 = mid(fabDays) + (assemblyDays ? mid(assemblyDays) : 0) + mid(shipDays);
  const p90 = fabDays[1] + (assemblyDays ? assemblyDays[1] : 0) + shipDays[1] + 2;
  const p50Date = addBusinessDays(now, p50);
  const p90Date = addBusinessDays(now, p90);

  if (p.layers >= 6) lower("6+ layer boards vary widely in price between shops.");
  if (p.quantity > 1000) lower("Runs over 1,000 boards are usually priced by hand.");
  if (p.widthMm > 300 || p.heightMm > 300) lower("Boards over 300 mm on a side fall outside most budget shops' standard panels.");
  if (p.shipTo === "OTHER") lower("Shipping to this region is poorly modelled.");
  if (overlapsNewYearShutdown(now, p90Date)) lower("The order window overlaps the Lunar New Year factory shutdown, which can add 1 to 3 weeks.");
  if (p.shipTo === "US") assumptions.push("US import tariffs on boards made in China change often and are not included.");

  assumptions.push(
    "Standard specs: 6/6 mil trace/space, 0.3 mm min drill, 1 oz copper, no impedance control, no castellations or blind vias.",
    "Fabrication starts the next business day after design files pass review.",
    "Dates count business days (Mon-Fri) from today and skip no public holidays.",
  );

  return {
    kind: "estimate",
    isFirmQuote: false,
    modelVersion: MODEL_VERSION,
    currency: "USD",
    input: p,
    cost: { total, perBoard, lines, excludes },
    leadTime: {
      fabricationBusinessDays: fabDays,
      assemblyBusinessDays: assemblyDays,
      shippingBusinessDays: shipDays,
      totalBusinessDays: { p50, p90 },
      deliveryDate: { p50: p50Date.toISOString().slice(0, 10), p90: p90Date.toISOString().slice(0, 10) },
    },
    confidence,
    confidenceReasons: reasons,
    assumptions,
    disclaimer:
      "ESTIMATE ONLY. This is not a quote or an offer. Real prices and dates come from a shop's firm quote, which depends on the design files. Tell the user it is an estimate and show the range, not just the middle value.",
    firmQuote: {
      available: false,
      note: "Firm quotes and orders through partner shops are coming soon. Call gateway_info for status.",
    },
  };
}
