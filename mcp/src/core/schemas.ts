import { z } from "zod";

export const CatalogSearchInput = z
  .object({
    text: z.string().max(200).optional().describe("Free text, e.g. 'wifi camera module' or an MPN"),
    kind: z.enum(["chip", "module", "board"]).optional(),
    category: z.string().max(80).optional().describe("Exact category, e.g. 'wifi-ble-module' or 'mcu'"),
    manufacturer: z.string().max(80).optional(),
    interfaces: z.array(z.string().max(40)).max(10).optional().describe("Item must expose all of these, e.g. ['I2C', 'SPI']"),
    radio: z.string().max(20).optional().describe("Radio prefix, e.g. 'wifi', 'ble', '802.15.4'"),
    region: z
      .enum(["US", "CA", "EU"])
      .optional()
      .describe("Only items certified for this market: US and CA need an FCC or ISED ID verified against the registry; EU needs a CE declaration on file"),
    certified: z
      .boolean()
      .optional()
      .describe("true: only certified items (for region if given). false: only items with none. Defaults to true when region is set."),
    limit: z.number().int().min(1).max(50).default(10),
    cursor: z.string().max(100).optional().describe("nextCursor from a previous page"),
  })
  .strict();

export const CatalogGetInput = z.object({ id: z.string().min(1).max(200).describe("Catalog item id from search") }).strict();
