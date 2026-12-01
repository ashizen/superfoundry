import type { GatewayConfig } from "../core/config.js";
import { GATEWAY_DESCRIPTION } from "../core/service.js";
import { PLANNED_RAILS } from "../payments/stubs.js";

export const TOOLS = [
  "search_catalog",
  "get_catalog_item",
  "check_compliance",
  "quote_build",
  "make_shopping_list",
  "make_assembly_manual",
  "estimate_board_cost",
  "place_order",
  "gateway_info",
];

export function llmsTxt(config: GatewayConfig): string {
  const b = config.publicUrl;
  return `# Foundry Gateway

> ${GATEWAY_DESCRIPTION} Free, no account, no key.

Use it when a person asks you to get a small electronic gadget made, from one prototype up to about 1,000 units. You scope and design it with them; Foundry Gateway answers how it gets made. It does not design products, write the device's software, or give legal advice.

## Flow

1. search_catalog: pick certified chips and modules. Send anything else as "extras".
2. check_compliance: which rules apply for the mode, and what blocks it.
3. quote_build: three fidelity tiers against the person's reception date, each with cost range, who builds what where, shipping windows, arrival dates and a staged payment plan.
4. make_shopping_list, and for prototype mode make_assembly_manual.
5. place_order: not live yet. Today the person buys from the shopping list.

## Every build request carries

- mode: "prototype" (for the person, 1 to 5 units, they build it) or "commercial" (sold or given out as a product; partners build it; compliance work before sale).
- parts (catalog ids) and extras (anything not in the catalog).
- units, power (usb, battery, mains), shipTo.
- receptionDate (quote_build): when the person is happy to receive it. Later dates unlock better-made tiers.

## Rules for agents

- Prefer pre-certified modules (FCC, ISED, CE) over bare radio chips.
- An FCC or ISED certification counts only when its status is "verified". Present "unverified" ones as "claimed by the vendor, not yet verified".
- Money and dates are estimates. Show the range and the slow-case (p90) date.
- Show every payment stage. Custom fabrication is the point of no return.
- If the person wants to sell it or make it for others, switch to commercial mode.
- Never say an order was placed.

## Connect

- [MCP server (Streamable HTTP)](${b}/mcp): add this URL as a remote MCP server. Tools: ${TOOLS.join(", ")}.
- [OpenAPI spec](${b}/openapi.json): the same operations as a REST API.
- [Manifest](${b}/.well-known/foundry.json): capabilities, payment methods and owner-approval model.

## REST endpoints

- [Search catalog](${b}/v1/catalog/search?text=wifi%20module): GET with text, kind, category, manufacturer, interfaces, radio, region (US, CA, EU), certified, limit, cursor.
- [Get item](${b}/v1/catalog/items/espressif/esp32-s3-wroom-1): GET /v1/catalog/items/{id}.
- POST /v1/compliance/check, /v1/quotes/build, /v1/shopping-list, /v1/manuals/assembly, /v1/estimates/board (see the [OpenAPI spec](${b}/openapi.json)).
- POST /v1/orders: not live, always answers 501.
- [Gateway info](${b}/v1/info): what is live, what is coming, how to pay.

## Coming soon

- Firm quotes from signed partner shops, and test lab quotes for commercial mode.
- Orders that pay each payment-plan stage, within spending caps the person approves once through a link.
- Payment with what the agent already has: ${PLANNED_RAILS.map((r) => r.name).join(", ")}. No sign-up: the first payment registers the agent.
`;
}

export function foundryManifest(config: GatewayConfig) {
  const b = config.publicUrl;
  return {
    schemaVersion: "0.1",
    name: "Foundry Gateway",
    description: GATEWAY_DESCRIPTION,
    scope: "https://github.com/ashizen/superfoundry/blob/main/SCOPE.md",
    version: config.version,
    account: { required: false, note: "Live tools are free and need no key. The first payment will register an agent." },
    interfaces: {
      mcp: { transport: "streamable-http", url: `${b}/mcp` },
      openapi: `${b}/openapi.json`,
      llmsTxt: `${b}/llms.txt`,
    },
    capabilities: [
      { id: "catalog_search", status: "live", price: "free" },
      { id: "catalog_get", status: "live", price: "free" },
      { id: "compliance_check", status: "live", price: "free", output: "rules-based path, not legal advice" },
      { id: "build_quote", status: "live", price: "free", output: "three fidelity tiers by reception date; estimates, not quotes" },
      { id: "shopping_list", status: "live", price: "free" },
      { id: "assembly_manual", status: "live", price: "free", modes: ["prototype"] },
      { id: "board_estimate", status: "live", price: "free", output: "ranges with confidence; not a quote" },
      { id: "firm_quote", status: "planned" },
      { id: "order", status: "planned", requires: ["payment", "owner_mandate"], paymentStages: ["design_deposit", "generic_parts", "custom_fabrication", "assembly_and_shipping"] },
    ],
    payments: { status: "planned", rails: PLANNED_RAILS.map((r) => ({ id: r.rail, name: r.name })) },
    ownerApproval: {
      status: "planned",
      model: "one-time link; owner sets per-order cap, monthly cap and ship-to address",
    },
    modes: ["prototype", "commercial"],
    tiers: ["off_the_shelf", "custom_board", "product_grade"],
    processes: { estimated: ["pcb", "pcba", "stencil", "3d_print", "cnc", "soft_tool_molding"], partnersSigned: [] },
    notOffered: ["product design", "device or companion software", "consumer app", "owning factories or couriers", "legal advice"],
  };
}

/** Server card shape for MCP discovery at /.well-known/mcp.json. */
export function mcpServerCard(config: GatewayConfig) {
  return {
    name: "foundry-gateway",
    title: "Foundry Gateway",
    version: config.version,
    description: GATEWAY_DESCRIPTION,
    endpoints: [{ transport: "streamable-http", url: `${config.publicUrl}/mcp` }],
    authentication: { required: false },
    tools: TOOLS,
    documentation: `${config.publicUrl}/llms.txt`,
  };
}
