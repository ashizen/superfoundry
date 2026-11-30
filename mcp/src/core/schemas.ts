import { z } from "zod";

export const CatalogSearchInput = z
  .object({
    text: z.string().max(200).optional().describe("Free text, e.g. 'wifi camera module' or an MPN"),
    kind: z.enum(["chip", "module", "board"]).optional(),
    category: z.string().max(80).optional().describe("Category prefix, e.g. 'radio-module' or 'power/charger'"),
    region: z
      .enum(["US", "CA", "EU"])
      .optional()
      .describe("Only items with a registry-verified radio certification for this market (FCC, ISED or CE)"),
    certified: z.boolean().optional().describe("Only items with at least one registry-verified certification"),
    limit: z.number().int().min(1).max(50).default(10),
    cursor: z.string().max(100).optional().describe("nextCursor from a previous page"),
  })
  .strict();

export const CatalogGetInput = z.object({ id: z.string().min(1).max(200).describe("Catalog item id from search") }).strict();
