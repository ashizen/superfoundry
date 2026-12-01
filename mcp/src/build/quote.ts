import { addBusinessDays, estimateBoard, type Confidence, type CostLine, type Range } from "../estimate/board.js";
import { checkCompliance, type ComplianceResult } from "./compliance.js";
import { add, BUILD_MODEL_VERSION, defaultAssembler, r2, range, scale, type ResolvedRequest } from "./parts.js";
import type { QuoteBuildParams, TierId } from "./schema.js";

type Stage = "design_deposit" | "generic_parts" | "custom_fabrication" | "assembly_and_shipping";

export interface RoutingStep {
  piece: string;
  who: string;
  where: string;
  partner: "you" | "distributor" | "not_signed";
}

export interface ScheduleWindow {
  step: string;
  businessDays: [number, number];
  /** Runs at the same time as the previous window. */
  parallel?: boolean;
}

export interface PaymentStage {
  stage: Stage;
  name: string;
  amount: Range;
  due: string;
  refund: string;
  pointOfNoReturn: boolean;
}

export interface TierQuote {
  tier: TierId;
  name: string;
  whatYouGet: string;
  meetsReceptionDate: "yes" | "at_risk" | "no";
  cost: { total: Range; perUnit: Range; lines: (CostLine & { stage: Stage })[] };
  schedule: { windows: ScheduleWindow[]; totalBusinessDays: { p50: number; p90: number }; deliveryDate: { p50: string; p90: string } };
  routing: RoutingStep[];
  paymentPlan: PaymentStage[];
  confidence: Confidence;
  notes: string[];
}

export interface BuildQuote {
  kind: "estimate";
  isFirmQuote: false;
  modelVersion: string;
  currency: "USD";
  request: { mode: string; units: number; receptionDate: string; shipTo: string; power: string; description?: string };
  tiers: TierQuote[];
  recommendation: { tier: TierId; reason: string };
  compliance: Pick<ComplianceResult, "path" | "summary" | "blockers">;
  excludes: string[];
  disclaimer: string;
}

const PARCEL_DAYS: Record<string, [number, number]> = { US: [2, 5], CA: [2, 6], EU: [3, 7], UK: [3, 7], AU: [4, 9], OTHER: [5, 12] };
const DESIGN_REVIEW_DAYS: [number, number] = [3, 5];

function line(item: string, r: Range, stage: Stage): CostLine & { stage: Stage } {
  return { item, ...r, stage };
}

function shellPrice(enc: { w: number; d: number; h: number }, units: number): Range {
  const v = (enc.w * enc.d * enc.h) / 1000; // cm³ of bounding box
  const k = units > 20 ? 0.7 : 1;
  return range((12 + 0.04 * v) * k, (30 + 0.12 * v) * k, (18 + 0.07 * v) * k);
}

function mid(r: [number, number]) {
  return Math.round((r[0] + r[1]) / 2);
}

/** Sequential windows add up; a window marked parallel overlaps the one before it. */
function totals(windows: ScheduleWindow[]): { p50: number; p90: number } {
  let p50 = 0;
  let p90 = 0;
  let prev: [number, number] = [0, 0];
  for (const w of windows) {
    if (w.parallel) {
      p50 += Math.max(0, mid(w.businessDays) - prev[0]);
      p90 += Math.max(0, w.businessDays[1] - prev[1]);
      prev = [Math.max(prev[0], mid(w.businessDays)), Math.max(prev[1], w.businessDays[1])];
    } else {
      p50 += mid(w.businessDays);
      p90 += w.businessDays[1];
      prev = [mid(w.businessDays), w.businessDays[1]];
    }
  }
  return { p50, p90: p90 + 2 };
}

function meets(date: { p50: string; p90: string }, receptionDate: string): TierQuote["meetsReceptionDate"] {
  if (date.p90 <= receptionDate) return "yes";
  if (date.p50 <= receptionDate) return "at_risk";
  return "no";
}

function paymentPlan(lines: (CostLine & { stage: Stage })[], mode: string): PaymentStage[] {
  const by = (s: Stage) => add(...lines.filter((l) => l.stage === s));
  const sub = add(by("generic_parts"), by("custom_fabrication"), by("assembly_and_shipping"));
  const deposit = range(Math.max(25, sub.low * 0.05), Math.max(25, sub.high * 0.05), Math.max(25, sub.mid * 0.05));
  return [
    {
      stage: "design_deposit",
      name: "Design deposit",
      amount: deposit,
      due: "To start: covers the compliance check and the build plan. Placeholder amount, gateway pricing is not set.",
      refund: "Not refundable.",
      pointOfNoReturn: false,
    },
    {
      stage: "generic_parts",
      name: "Generic parts",
      amount: by("generic_parts"),
      due: "When parts are ordered.",
      refund: "Refundable until they ship; standard parts can be resold after.",
      pointOfNoReturn: false,
    },
    {
      stage: "custom_fabrication",
      name: "Custom fabrication",
      amount: by("custom_fabrication"),
      due: "Before a partner starts making your board or shell.",
      refund: "Not refundable once production starts.",
      pointOfNoReturn: true,
    },
    {
      stage: "assembly_and_shipping",
      name: mode === "prototype" ? "Shipping" : "Assembly and shipping",
      amount: by("assembly_and_shipping"),
      due: "On completion.",
      refund: "Paid only when the work is done.",
      pointOfNoReturn: false,
    },
  ];
}

export function quoteBuild(req: QuoteBuildParams, resolved: ResolvedRequest, now: Date): BuildQuote {
  const assembler = defaultAssembler(req);
  const self = assembler === "self";
  const prototype = req.mode === "prototype";
  const u = req.units;
  const enc = req.enclosureMm ?? { w: 80, d: 80, h: 60 };
  const board = { widthMm: 50, heightMm: 50, layers: 2 as const, ...req.board };
  const parcel = PARCEL_DAYS[req.shipTo] ?? PARCEL_DAYS.OTHER;
  const dist = "Distributors (e.g. Digi-Key, Mouser, LCSC)";
  const extrasCost = add(...resolved.extras.map((e) => scale(e.price, e.qtyPerUnit * u)));
  const shell = scale(shellPrice(enc, u), u);

  const finalAssembly = (): { lines: (CostLine & { stage: Stage })[]; windows: ScheduleWindow[]; routing: RoutingStep } =>
    self
      ? {
          lines: [],
          windows: [{ step: "You assemble it from the manual (about an evening)", businessDays: [1, 2] }],
          routing: { piece: "Final assembly", who: "You, with the generated manual", where: "Your desk", partner: "you" },
        }
      : {
          lines: [
            line(`Final assembly and test, ${u} unit(s)`, scale(range(15, 40, 25), u), "assembly_and_shipping"),
            line(`Shipping finished units to ${req.shipTo}`, range(10 + 2 * u, 25 + 4 * u), "assembly_and_shipping"),
          ],
          windows: [
            { step: "Partner assembles and tests", businessDays: [3, 6] },
            { step: `Ships to you (${req.shipTo})`, businessDays: parcel },
          ],
          routing: { piece: "Final assembly and test", who: "Assembly partner", where: "Near the board partner or near you", partner: "not_signed" },
        };

  const finish = (
    tier: TierId,
    name: string,
    whatYouGet: string,
    lines: (CostLine & { stage: Stage })[],
    windows: ScheduleWindow[],
    routing: RoutingStep[],
    confidence: Confidence,
    notes: string[],
  ): TierQuote => {
    const total = add(...lines);
    const t = totals(windows);
    const deliveryDate = {
      p50: addBusinessDays(now, t.p50).toISOString().slice(0, 10),
      p90: addBusinessDays(now, t.p90).toISOString().slice(0, 10),
    };
    return {
      tier,
      name,
      whatYouGet,
      meetsReceptionDate: meets(deliveryDate, req.receptionDate),
      cost: { total, perUnit: scale(total, 1 / u), lines },
      schedule: { windows, totalBusinessDays: t, deliveryDate },
      routing,
      paymentPlan: paymentPlan(lines, req.mode),
      confidence,
      notes,
    };
  };

  const fa = finalAssembly();

  // Tier 1: off the shelf. Dev boards and breakouts, printed shell.
  const t1Lines = [
    line(
      `Dev boards and breakouts for ${resolved.parts.length} catalog part(s), x${u}`,
      add(...resolved.parts.map((p) => scale(p.breakoutPrice, p.qtyPerUnit * u))),
      "generic_parts",
    ),
    ...(resolved.extras.length ? [line(`Extras (${resolved.extras.map((e) => e.name).join(", ")})`, extrasCost, "generic_parts")] : []),
    line("Wires, headers and fasteners", scale(range(5, 15), u), "generic_parts"),
    line(`Parts shipping to ${self ? "you" : "the assembler"}`, range(8, 25), "generic_parts"),
    line(`3D-printed shell, ${enc.w}x${enc.d}x${enc.h} mm, x${u}`, shell, "custom_fabrication"),
    line("Shell shipping", range(8, 20), "custom_fabrication"),
    ...fa.lines,
  ];
  const t1 = finish(
    "off_the_shelf",
    "Off-the-shelf",
    "Dev boards and breakout boards connected with wires or headers, in a 3D-printed shell. Works, looks home-made.",
    t1Lines,
    [
      { step: "Parts ship from distributors", businessDays: [parcel[0] + 1, parcel[1] + 1] },
      { step: "Shell printed and shipped", businessDays: [2 + parcel[0], 5 + parcel[1]], parallel: true },
      ...fa.windows,
    ],
    [
      { piece: "Dev boards, breakouts, extras", who: self ? "You buy them from the shopping list" : "Assembly partner buys them", where: dist, partner: "distributor" },
      { piece: "3D-printed shell", who: "Print partner", where: `Near ${req.shipTo}`, partner: "not_signed" },
      fa.routing,
    ],
    "medium",
    ["Fastest way to hold it in your hands. Bigger and less tidy than a custom board."],
  );

  // Tier 2: custom board. Partner makes the PCB; in prototype mode the radio module is fitted by the person.
  const fittedByPerson = prototype && self;
  const onBoard = resolved.parts.filter((p) => !(fittedByPerson && p.radio));
  const separate = resolved.parts.filter((p) => fittedByPerson && p.radio);
  const pcbaQty = Math.max(u, 5);
  const est = estimateBoard(
    {
      quantity: pcbaQty,
      widthMm: board.widthMm,
      heightMm: board.heightMm,
      layers: board.layers,
      shipTo: req.shipTo,
      shipping: "express",
      ...(onBoard.length
        ? {
            assembly: {
              uniqueParts: onBoard.length + 8,
              smtJointsPerBoard: onBoard.reduce((n, p) => n + 30 * p.qtyPerUnit, 0) + 60,
              partsCostPerBoardUsd: r2(onBoard.reduce((n, p) => n + p.partPrice.mid * p.qtyPerUnit, 0) + 1.5),
            },
          }
        : {}),
    },
    now,
  );
  const boardLines = est.cost.lines.map((l) =>
    line(`Board partner: ${l.item}`, l, l.item.startsWith("Components") ? "generic_parts" : "custom_fabrication"),
  );
  const separateCost = add(...separate.map((p) => scale(p.partPrice, p.qtyPerUnit * u)));
  const t2Lines = [
    ...boardLines,
    ...(separate.length ? [line(`Radio module(s) shipped to you to fit: ${separate.map((p) => p.item.mpn).join(", ")}`, add(separateCost, range(8, 20)), "generic_parts")] : []),
    ...(resolved.extras.length ? [line(`Extras (${resolved.extras.map((e) => e.name).join(", ")})`, add(extrasCost, range(5, 15)), "generic_parts")] : []),
    line(`3D-printed shell, ${enc.w}x${enc.d}x${enc.h} mm, x${u}`, shell, "custom_fabrication"),
    line("Shell shipping", range(8, 20), "custom_fabrication"),
    ...fa.lines,
  ];
  const t2Notes = [`Boards are made in batches of at least 5; you get ${pcbaQty}.`];
  if (fittedByPerson && separate.length) {
    t2Notes.push("Prototype mode: the partner builds the board without the radio module, and you fit the pre-certified module yourself. That keeps it on the home-built path.");
  }
  const t2 = finish(
    "custom_board",
    "Custom board",
    `A ${board.widthMm}x${board.heightMm} mm custom circuit board assembled by a partner, in a 3D-printed shell. Small and tidy.`,
    t2Lines,
    [
      { step: "Design files checked before fabrication", businessDays: DESIGN_REVIEW_DAYS },
      { step: "Board made, assembled and shipped", businessDays: [est.leadTime.totalBusinessDays.p50 - 2, est.leadTime.totalBusinessDays.p90] },
      { step: "Shell printed and shipped", businessDays: [2 + parcel[0], 5 + parcel[1]], parallel: true },
      ...fa.windows,
    ],
    [
      { piece: "Design file check", who: "Foundry Gateway", where: "Online", partner: "not_signed" },
      { piece: fittedByPerson ? "Circuit board, assembled without the radio module" : "Circuit board, fully assembled", who: "Board partner (PCB and PCBA)", where: "Shenzhen, China (typical for small runs)", partner: "not_signed" },
      ...(separate.length ? [{ piece: "Radio module(s)", who: "You buy them from the shopping list", where: dist, partner: "distributor" as const }] : []),
      { piece: "3D-printed shell", who: "Print partner", where: `Near ${req.shipTo}`, partner: "not_signed" },
      fa.routing,
    ],
    est.confidence === "low" ? "low" : "medium",
    [...t2Notes, ...est.confidenceReasons],
  );

  // Tier 3: product grade. Custom board plus a machined or molded enclosure.
  const molded = u >= 50;
  const encSize = Math.max(1, (enc.w * enc.d * enc.h) / 384_000);
  const encLines = molded
    ? [
        line("Enclosure mold (soft tooling, one-time)", range(2500, 9000, 4500), "custom_fabrication"),
        line(`Molded enclosures, x${u}`, scale(range(3, 10, 5), u * encSize), "custom_fabrication"),
      ]
    : [line(`Machined enclosures with finish, x${u}`, scale(range(60, 220, 110), u * encSize), "custom_fabrication")];
  const t3Lines = [
    ...boardLines,
    ...(separate.length ? [line(`Radio module(s) shipped to you to fit: ${separate.map((p) => p.item.mpn).join(", ")}`, add(separateCost, range(8, 20)), "generic_parts")] : []),
    ...(resolved.extras.length ? [line(`Extras (${resolved.extras.map((e) => e.name).join(", ")})`, add(extrasCost, range(5, 15)), "generic_parts")] : []),
    ...encLines,
    line("Enclosure shipping", range(25, 80), "custom_fabrication"),
    ...fa.lines,
  ];
  const t3 = finish(
    "product_grade",
    "Product-grade",
    `Custom board in a ${molded ? "molded" : "machined"} enclosure with a proper finish. Looks like something from a shop.`,
    t3Lines,
    [
      { step: "Design checked for manufacturing", businessDays: [5, 10] },
      { step: "Board made, assembled and shipped", businessDays: [est.leadTime.totalBusinessDays.p50 - 2, est.leadTime.totalBusinessDays.p90] },
      { step: molded ? "Mold made, parts molded and shipped" : "Enclosure machined, finished and shipped", businessDays: molded ? [30, 45] : [20, 35], parallel: true },
      ...fa.windows,
    ],
    [
      { piece: "Design check for manufacturing", who: "Foundry Gateway", where: "Online", partner: "not_signed" },
      { piece: fittedByPerson ? "Circuit board, assembled without the radio module" : "Circuit board, fully assembled", who: "Board partner (PCB and PCBA)", where: "Shenzhen, China (typical for small runs)", partner: "not_signed" },
      ...(separate.length ? [{ piece: "Radio module(s)", who: "You buy them from the shopping list", where: dist, partner: "distributor" as const }] : []),
      { piece: molded ? "Molded enclosure" : "Machined enclosure", who: molded ? "Molding partner" : "Machining partner", where: "Shenzhen or local", partner: "not_signed" },
      fa.routing,
    ],
    "low",
    [molded ? "From 50 units, a soft-tooled mold is cheaper per unit than machining." : "Under 50 units, machining beats paying for a mold.", "Enclosure prices vary a lot with shape and finish."],
  );

  const tiers = [t1, t2, t3];
  const pick =
    [...tiers].reverse().find((t) => t.meetsReceptionDate === "yes") ??
    [...tiers].reverse().find((t) => t.meetsReceptionDate === "at_risk") ??
    t1;
  const nextUp = tiers[tiers.indexOf(pick) + 1];
  let reason =
    pick.meetsReceptionDate === "yes"
      ? `${pick.name} is the best-made option that arrives by ${req.receptionDate} even on a slow schedule.`
      : pick.meetsReceptionDate === "at_risk"
        ? `${pick.name} arrives by ${req.receptionDate} on a typical schedule but could be late on a slow one.`
        : `No tier arrives by ${req.receptionDate}. The fastest, ${pick.name}, typically arrives ${pick.schedule.deliveryDate.p50}.`;
  if (nextUp) reason += ` Moving the reception date to ${nextUp.schedule.deliveryDate.p90} unlocks ${nextUp.name}.`;

  const compliance = checkCompliance(req, resolved);
  if (compliance.path === "blocked") reason = `Fix the compliance blockers first. ${reason}`;

  return {
    kind: "estimate",
    isFirmQuote: false,
    modelVersion: BUILD_MODEL_VERSION,
    currency: "USD",
    request: { mode: req.mode, units: u, receptionDate: req.receptionDate, shipTo: req.shipTo, power: req.power, description: req.description },
    tiers,
    recommendation: { tier: pick.tier, reason },
    compliance: { path: compliance.path, summary: compliance.summary, blockers: compliance.blockers },
    excludes: [
      "Taxes, import duties and tariffs",
      "Compliance testing for commercial mode (lab partners not signed)",
      "Design work: the schematic, board layout, firmware and shell model come from your agent",
    ],
    disclaimer:
      "ESTIMATE ONLY. Partner shops are not signed yet, so every number is a range from published price patterns, not a quote. Show the person the range and the slow-case (p90) date, not just the middle.",
  };
}
