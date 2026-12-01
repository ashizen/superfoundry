import { z } from "zod";
import { ShipRegion } from "../estimate/schema.js";

/**
 * The fields every build request carries. The customer's agent designs the
 * product; it sends the gateway the parts it picked and the person's
 * constraints, and the gateway answers how it gets made.
 */

export const Mode = z
  .enum(["prototype", "commercial"])
  .describe(
    "prototype: for the person's own use, 1 to 5 units, they assemble it from a shopping list and manual. commercial: it will be sold or given out as a product, partners build it, and it needs end-product compliance before sale.",
  );

export const PartLine = z
  .object({
    id: z.string().min(1).max(200).describe("Catalog item id, e.g. espressif/esp32-s3-wroom-1"),
    qtyPerUnit: z.number().int().min(1).max(100).default(1),
  })
  .strict();

export const ExtraLine = z
  .object({
    name: z.string().min(1).max(120).describe("Something not in the catalog yet, e.g. '40 mm 4 ohm speaker'"),
    qtyPerUnit: z.number().int().min(1).max(100).default(1),
    unitCostUsd: z.number().min(0).max(10_000).optional().describe("Known price per piece, if the agent has one"),
    kind: z.enum(["speaker", "battery", "display", "button", "cable", "power_adapter", "hardware", "other"]).default("other"),
  })
  .strict();

export const Power = z
  .enum(["usb", "battery", "mains"])
  .describe("usb: powered by a certified USB adapter. battery: has a rechargeable cell. mains: wired to wall power inside the device.");

export const buildRequestShape = {
  mode: Mode,
  description: z.string().max(500).optional().describe("One line on what it is, e.g. 'talking desk companion'"),
  parts: z.array(PartLine).min(1).max(40).describe("Catalog parts per finished unit"),
  extras: z.array(ExtraLine).max(40).default([]).describe("Parts that are not in the catalog"),
  units: z.number().int().min(1).max(1000).default(1).describe("How many finished units"),
  power: Power.default("usb"),
  shipTo: ShipRegion.default("US"),
  assembledBy: z
    .enum(["self", "partner"])
    .optional()
    .describe("Who does the final assembly. Defaults to self for prototype and partner for commercial."),
};

export const BuildRequest = z.object(buildRequestShape).strict();
export type BuildRequestInput = z.input<typeof BuildRequest>;
export type BuildRequestParams = z.output<typeof BuildRequest>;

export const Tier = z.enum(["off_the_shelf", "custom_board", "product_grade"]);
export type TierId = z.infer<typeof Tier>;

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "Not a real date");

export const quoteBuildShape = {
  ...buildRequestShape,
  receptionDate: isoDate.describe(
    "The date the person is happy to receive it by (YYYY-MM-DD). This is the patience setting: a later date unlocks better-made tiers.",
  ),
  board: z
    .object({
      widthMm: z.number().min(10).max(300).default(50),
      heightMm: z.number().min(10).max(300).default(50),
      layers: z.union([z.literal(2), z.literal(4)]).default(2),
    })
    .strict()
    .optional()
    .describe("Custom board size for the custom_board and product_grade tiers. Defaults to 50 x 50 mm, 2 layers."),
  enclosureMm: z
    .object({ w: z.number().min(10).max(400), d: z.number().min(10).max(400), h: z.number().min(5).max(400) })
    .strict()
    .optional()
    .describe("Outer size of the shell. Defaults to 80 x 80 x 60 mm."),
};
export const QuoteBuildInput = z.object(quoteBuildShape).strict();
export type QuoteBuildParams = z.output<typeof QuoteBuildInput>;

export const shoppingListShape = {
  ...buildRequestShape,
  tier: Tier.default("off_the_shelf").describe(
    "off_the_shelf: dev boards and breakouts. custom_board / product_grade: loose parts for the board partner (in prototype mode the radio module ships to the person to fit).",
  ),
};
export const ShoppingListInput = z.object(shoppingListShape).strict();
export type ShoppingListParams = z.output<typeof ShoppingListInput>;

export const manualShape = {
  ...buildRequestShape,
  tier: z
    .enum(["off_the_shelf", "custom_board"])
    .default("off_the_shelf")
    .describe("off_the_shelf: wire dev boards and breakouts. custom_board: fit the radio module onto a partner-made board."),
};
export const ManualInput = z.object(manualShape).strict();
export type ManualParams = z.output<typeof ManualInput>;

export const placeOrderShape = {
  quoteRef: z.string().max(200).optional().describe("Reference from quote_build"),
  tier: Tier.optional(),
  stage: z.enum(["design_deposit", "generic_parts", "custom_fabrication", "assembly_and_shipping"]).optional(),
};
export const PlaceOrderInput = z.object(placeOrderShape).strict();
