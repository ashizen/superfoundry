import { z } from "zod";

export const ShipRegion = z.enum(["US", "CA", "EU", "UK", "AU", "OTHER"]);

export const BoardEstimateInput = z
  .object({
    quantity: z.number().int().min(1).max(10_000).describe("Number of boards"),
    widthMm: z.number().min(5).max(600).describe("Board width in mm"),
    heightMm: z.number().min(5).max(600).describe("Board height in mm"),
    layers: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(6), z.literal(8), z.literal(10)]).default(2),
    thicknessMm: z.number().min(0.4).max(3.2).default(1.6),
    finish: z.enum(["HASL", "HASL_LEAD_FREE", "ENIG"]).default("HASL_LEAD_FREE"),
    solderMaskColor: z.enum(["green", "black", "white", "blue", "red", "other"]).default("green"),
    stencil: z.boolean().default(false).describe("Add a solder paste stencil"),
    assembly: z
      .object({
        sides: z.union([z.literal(1), z.literal(2)]).default(1),
        uniqueParts: z.number().int().min(1).max(500).describe("Distinct BOM lines to place"),
        smtJointsPerBoard: z.number().int().min(0).max(20_000).describe("SMT solder joints (pads) per board"),
        thtJointsPerBoard: z.number().int().min(0).max(2_000).default(0).describe("Through-hole joints per board"),
        partsCostPerBoardUsd: z
          .number()
          .min(0)
          .optional()
          .describe("Component cost per board, if known. Leave out to estimate assembly labour only."),
      })
      .optional()
      .describe("Include for PCB assembly (PCBA). Leave out for bare boards."),
    shipTo: ShipRegion.default("US"),
    shipping: z.enum(["economy", "express"]).default("express"),
    speed: z.enum(["standard", "fast"]).default("standard").describe("fast = expedited fabrication"),
  })
  .strict();

export type BoardEstimateInput = z.input<typeof BoardEstimateInput>;
export type BoardEstimateParams = z.output<typeof BoardEstimateInput>;
