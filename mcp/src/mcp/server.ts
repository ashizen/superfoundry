import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ZodError } from "zod";
import { CatalogGetInput, CatalogSearchInput } from "../core/schemas.js";
import type { GatewayService } from "../core/service.js";
import { BoardEstimateInput } from "../estimate/schema.js";
import { buildRequestShape, manualShape, placeOrderShape, quoteBuildShape, shoppingListShape } from "../build/schema.js";

export const SERVER_INSTRUCTIONS = `Foundry Gateway is where you come to get a person's gadget made. You (the agent) scope and design it with the person; the gateway answers how it gets made.
Typical flow: search_catalog -> check_compliance -> quote_build (with the person's reception date) -> make_shopping_list and, for prototype mode, make_assembly_manual. place_order is not live yet.
- Every build request has a mode. prototype: for the person, 1 to 5 units, they assemble it from the manual and buy parts themselves. commercial: sold or given out as a product; partners build it and it needs compliance work before sale. If the person mentions selling, or making them for friends, switch to commercial.
- Ask for the reception date (when they are happy to receive it). Later dates unlock better-made tiers; show the person the tiers and the recommendation.
- Prefer pre-certified modules (FCC, ISED, CE) over bare radio chips.
- An FCC or ISED certification is only "certified" when its status is "verified". Present "unverified" ones as "claimed by the vendor, not yet verified". CE "declared" is the maker's own declaration.
- All money and dates are estimates: show the low-high range and the slow-case (p90) date. Show each payment stage and point out the point of no return (custom fabrication).
- The gateway does not design products, write device software or give legal advice. Do not tell the person an order was placed.`;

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
    "check_compliance",
    {
      title: "Check the compliance path for a build",
      description:
        "Given the mode (prototype or commercial), catalog parts, units, power and who assembles, say which compliance path the build is on (home-built, marketed product, or blocked), what blocks it, what has to happen, the label text, and each module's grant conditions. Rules-based planning aid for US FCC and Canada ISED, not legal advice. Free, no key.",
      inputSchema: buildRequestShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const r = await service.checkCompliance(args);
        return ok(r, r.summary);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "quote_build",
    {
      title: "Quote a build as fidelity tiers by reception date",
      description:
        "Quote a whole build against the date the person wants it. Returns three tiers (off_the_shelf ~1 week, custom_board 3-6 weeks, product_grade 2-3 months), each with a cost range, who builds what where, shipping windows, typical and slow-case arrival dates, whether it makes the reception date, and a staged payment plan with the point of no return. Recommends the best-made tier that still arrives in time. ESTIMATES ONLY, partner shops are not signed yet. Free, no key.",
      inputSchema: quoteBuildShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const q = await service.quoteBuild(args);
        const lines = q.tiers.map(
          (t) =>
            `${t.name}: ${usd(t.cost.total.low)}-${usd(t.cost.total.high)}, typical ${t.schedule.deliveryDate.p50}, slow case ${t.schedule.deliveryDate.p90}, makes the date: ${t.meetsReceptionDate}`,
        );
        return ok(q, `ESTIMATE (not a quote). ${lines.join(". ")}. Recommended: ${q.recommendation.reason} Compliance: ${q.compliance.summary}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "make_shopping_list",
    {
      title: "Make the shopping list (bill of materials)",
      description:
        "Turn the parts into a shopping list for a tier: quantities, price ranges, where to buy, certification status, links, and which items are not certified catalog parts. In prototype mode the person buys these in their own name. Free, no key.",
      inputSchema: shoppingListShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const l = await service.makeShoppingList(args);
        return ok(l, `${l.lines.length} line(s), about ${usd(l.total.low)}-${usd(l.total.high)} before shipping and tax.${l.notInCatalog.length ? ` Not in the catalog: ${l.notInCatalog.join(", ")}.` : ""}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "make_assembly_manual",
    {
      title: "Make a build-it-yourself assembly manual",
      description:
        "Generate a step-by-step, IKEA-style assembly manual for prototype mode (the person builds it), ending with a compliance page from the modules' grant conditions and label text. Refuses commercial mode, mains power, and anything check_compliance blocks. Returns structured steps and Markdown. Free, no key.",
      inputSchema: manualShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const m = await service.makeAssemblyManual(args);
        return { ...ok(m, `${m.title}: ${m.steps.length} steps.`), content: [{ type: "text", text: m.markdown }, { type: "text", text: JSON.stringify(m, null, 2) }] };
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "place_order",
    {
      title: "Place an order (not live yet)",
      description:
        "NOT LIVE. Will pay the next stage of a quote's payment plan and book partners, within spending caps the person approved once. Today it always refuses and nothing is charged.",
      inputSchema: placeOrderShape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const r = service.placeOrder(args);
        return ok(r, r.message);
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
        "Foundry Gateway: catalog, compliance check, tiered build quotes, shopping lists, assembly manuals and board estimates are live and free (estimates, not quotes). Firm quotes and orders are coming.",
      ),
  );

  return server;
}
