import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ZodError } from "zod";
import { CatalogGetInput, CatalogSearchInput } from "../core/schemas.js";
import type { GatewayService } from "../core/service.js";
import { BoardEstimateInput } from "../estimate/schema.js";

export const SERVER_INSTRUCTIONS = `Foundry Gateway helps you plan small hardware builds: pick chips and pre-certified radio modules, and estimate what circuit boards cost and when they arrive.
- Prefer pre-certified modules (FCC, ISED, CE) over bare radio chips: they save the user a certification bill.
- An FCC or ISED certification is only "certified" when its status is "verified". Present "unverified" ones as "claimed by the vendor, not yet verified". CE "declared" is the maker's own declaration.
- Board estimates are ranges with a confidence level, not quotes. Always say "estimate", show the low-high range and the slow-case (p90) date.
- Ordering and firm quotes are not live yet. Do not tell the user an order was placed.`;

function ok(data: unknown, summary: string): CallToolResult {
  return {
    content: [
      { type: "text", text: summary },
      { type: "text", text: JSON.stringify(data, null, 2) },
    ],
    structuredContent: data as Record<string, unknown>,
  };
}

function fail(err: unknown): CallToolResult {
  const message =
    err instanceof ZodError
      ? `Invalid input: ${err.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`
      : err instanceof Error
        ? err.message
        : String(err);
  return { isError: true, content: [{ type: "text", text: message }] };
}

const usd = (n: number) => `$${n.toFixed(2)}`;

export function createMcpServer(service: GatewayService, version: string): McpServer {
  const server = new McpServer(
    { name: "foundry-gateway", title: "Foundry Gateway", version },
    { instructions: SERVER_INSTRUCTIONS },
  );

  server.registerTool(
    "search_catalog",
    {
      title: "Search chips and modules",
      description:
        "Search the Foundry Catalog of chips, pre-certified modules and dev boards. Filter by kind, category, manufacturer, interfaces, radio, and by certification for a market (US: FCC registry-verified, CA: ISED registry-verified, EU: CE declared). Ids look like espressif/esp32-s3-wroom-1. Free, no key.",
      inputSchema: CatalogSearchInput.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const page = await service.searchCatalog(args);
        const summary = page.items.length
          ? `${page.items.length} result(s)${page.nextCursor ? `, more with cursor "${page.nextCursor}"` : ""}: ${page.items.map((i) => `${i.id} (${i.name})`).join("; ")}`
          : "No matching items. Try fewer filters; region and certified only match certifications that have been checked.";
        return ok(page, summary);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "get_catalog_item",
    {
      title: "Get chip or module details",
      description:
        "Get full details for one catalog item: certifications with verification status and modular-approval conditions, interfaces, footprint, datasheet, reference designs, open firmware and known-good pairings.",
      inputSchema: CatalogGetInput.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const item = await service.getCatalogItem(args);
        if (!item) return fail(new Error(`No catalog item with id "${args.id}". Use search_catalog to find ids.`));
        return ok(item, `${item.name} (${item.mpn}) by ${item.manufacturer}.`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "estimate_board_cost",
    {
      title: "Estimate circuit board cost and delivery",
      description:
        "Estimate the cost and delivery dates for bare PCBs, an optional stencil, and optional PCB assembly (PCBA). Returns low/mid/high cost ranges, typical (p50) and slow-case (p90) delivery dates, and a confidence level. ESTIMATE ONLY, not a quote. Free, no key.",
      inputSchema: BoardEstimateInput.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const est = service.estimateBoard(args);
        const t = est.cost.total;
        const summary = `ESTIMATE (not a quote), ${est.confidence} confidence: ${usd(t.low)} to ${usd(t.high)} total (typical ${usd(t.mid)}, ${usd(est.cost.perBoard.mid)} per board). Typical arrival ${est.leadTime.deliveryDate.p50}, slow case ${est.leadTime.deliveryDate.p90}.`;
        return ok(est, summary);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "gateway_info",
    {
      title: "What this gateway does and how to pay",
      description:
        "Describe live and upcoming capabilities, accepted payment methods (x402, Stripe machine payments, ACP, AP2), the owner-approval model with spending caps, and machine-readable links.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () =>
      ok(
        service.info(),
        "Foundry Gateway: catalog search and board estimates are live and free. Firm quotes and orders are coming soon.",
      ),
  );

  return server;
}
