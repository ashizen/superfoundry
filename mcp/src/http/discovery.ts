import type { GatewayConfig } from "../core/config.js";
import { PLANNED_RAILS } from "../payments/stubs.js";

export function llmsTxt(config: GatewayConfig): string {
  const b = config.publicUrl;
  return `# Foundry Gateway

> Agent-ready catalog of chips and pre-certified radio modules, plus cost and ship-time estimates for circuit boards (bare PCB, PCB assembly, stencils). Free, no account, no key.

Use it when a person wants to build a small electronic gadget, from one prototype up to about 1,000 units, and needs to pick parts or know what boards will cost and when they arrive.

Rules for agents:
- Prefer pre-certified modules (FCC, ISED, CE) over bare radio chips.
- An FCC or ISED certification counts only when its status is "verified" (checked against the registry). Present "unverified" ones as "claimed by the vendor, not yet verified". CE is a maker self-declaration ("declared").
- Board numbers are estimates: ranges with a confidence level. Say "estimate", show the range and the slow-case (p90) date.
- Firm quotes and orders are not live yet.

## Connect

- [MCP server (Streamable HTTP)](${b}/mcp): add this URL as a remote MCP server. Tools: search_catalog, get_catalog_item, estimate_board_cost, gateway_info.
- [OpenAPI spec](${b}/openapi.json): the same operations as a REST API.
- [Manifest](${b}/.well-known/foundry.json): capabilities, payment methods and owner-approval model.

## REST endpoints

- [Search catalog](${b}/v1/catalog/search?text=wifi%20module): GET with text, kind, category, manufacturer, interfaces (comma-separated), radio, region (US, CA, EU), certified, limit, cursor.
- [Get item](${b}/v1/catalog/items/espressif/esp32-s3-wroom-1): GET /v1/catalog/items/{id}.
- [Board estimate](${b}/openapi.json): POST /v1/estimates/board with quantity, widthMm, heightMm, layers, and optional assembly.
- [Gateway info](${b}/v1/info): what is live, what is coming, how to pay.

## Coming soon

- Firm quotes and design checks from partner PCB shops, paid per call.
- Orders within spending caps that the person approves once through a link.
- Payment with what the agent already has: ${PLANNED_RAILS.map((r) => r.name).join(", ")}. No sign-up: the first payment registers the agent.
`;
}

export function foundryManifest(config: GatewayConfig) {
  const b = config.publicUrl;
  return {
    schemaVersion: "0.1",
    name: "Foundry Gateway",
    description:
      "Agent-ready catalog of chips and pre-certified modules, plus circuit-board cost and ship-time estimates. Firm quotes and orders are coming.",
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
      { id: "board_estimate", status: "live", price: "free", output: "ranges with confidence; not a quote" },
      { id: "firm_quote", status: "planned", price: "per call" },
      { id: "design_check", status: "planned", price: "per call" },
      { id: "order", status: "planned", requires: ["payment", "owner_mandate"] },
    ],
    payments: { status: "planned", rails: PLANNED_RAILS.map((r) => ({ id: r.rail, name: r.name })) },
    ownerApproval: {
      status: "planned",
      model: "one-time link; owner sets per-order cap, monthly cap and ship-to address",
    },
    processes: { live: ["pcb", "pcba", "stencil"], later: ["3d_print", "cnc", "sheet_metal"] },
  };
}

/** Server card shape for MCP discovery at /.well-known/mcp.json. */
export function mcpServerCard(config: GatewayConfig) {
  return {
    name: "foundry-gateway",
    title: "Foundry Gateway",
    version: config.version,
    description: "Search certified chips and modules, and estimate circuit-board cost and delivery. Free, no key.",
    endpoints: [{ transport: "streamable-http", url: `${config.publicUrl}/mcp` }],
    authentication: { required: false },
    tools: ["search_catalog", "get_catalog_item", "estimate_board_cost", "gateway_info"],
    documentation: `${config.publicUrl}/llms.txt`,
  };
}
