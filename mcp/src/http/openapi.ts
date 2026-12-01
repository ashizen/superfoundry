import { zodToJsonSchema } from "zod-to-json-schema";
import type { GatewayConfig } from "../core/config.js";
import { CatalogSearchInput } from "../core/schemas.js";
import { BoardEstimateInput } from "../estimate/schema.js";

const js = (schema: Parameters<typeof zodToJsonSchema>[0]) => {
  const out = zodToJsonSchema(schema, { target: "openApi3", $refStrategy: "none" }) as Record<string, unknown>;
  delete out.$schema;
  return out;
};

const range = {
  type: "object",
  required: ["low", "mid", "high"],
  properties: { low: { type: "number" }, mid: { type: "number" }, high: { type: "number" } },
};

const certification = {
  type: "object",
  required: ["scheme", "id", "status", "note"],
  properties: {
    scheme: { type: "string", enum: ["FCC", "ISED", "CE"] },
    id: { type: "string" },
    status: {
      type: "string",
      enum: ["verified", "unverified", "mismatch", "declared"],
      description: "FCC/ISED: only 'verified' means the ID was checked against the registry. CE: 'declared' means a maker's Declaration of Conformity is on file.",
    },
    holder: { type: "string" },
    conditions: { type: "array", items: { type: "string" }, description: "Modular approval limits, such as antenna type" },
    approvalType: { type: "string", enum: ["full-modular", "limited-modular", "end-product", "unknown"] },
    url: { type: "string" },
    claimSource: { type: "object", properties: { url: { type: "string" }, title: { type: "string" }, retrievedAt: { type: "string" } } },
    verifiedAt: { type: "string", format: "date" },
    note: { type: "string", description: "Plain-language status for showing to a person" },
  },
};

const summary = {
  type: "object",
  required: ["id", "kind", "mpn", "manufacturer", "name", "category", "description", "certifications"],
  properties: {
    id: { type: "string", example: "espressif/esp32-s3-wroom-1" },
    kind: { type: "string", enum: ["chip", "module", "board"] },
    interfaces: { type: "array", items: { type: "string" } },
    certifiedRegions: { type: "array", items: { type: "string", enum: ["US", "CA", "EU"] } },
    mpn: { type: "string" },
    manufacturer: { type: "string" },
    name: { type: "string" },
    category: { type: "string" },
    description: { type: "string" },
    certifications: { type: "array", items: certification },
  },
};

const link = { type: "object", properties: { title: { type: "string" }, url: { type: "string" } } };

export function buildOpenApi(config: GatewayConfig) {
  const searchSchema = js(CatalogSearchInput) as { properties: Record<string, Record<string, unknown>> };
  const searchParams = Object.entries(searchSchema.properties).map(([name, schema]) => ({
    name,
    in: "query",
    required: false,
    description: schema.description,
    schema: { ...schema, description: undefined },
  }));

  return {
    openapi: "3.0.3",
    info: {
      title: "Foundry Gateway API",
      version: config.version,
      description:
        "Agent-ready catalog of chips and pre-certified modules, and cost and ship-time estimates for circuit boards. The same operations are available as MCP tools at /mcp. All endpoints below are free and need no key. Estimates are ranges with a confidence level, not quotes.",
    },
    servers: [{ url: config.publicUrl }],
    paths: {
      "/v1/catalog/search": {
        get: {
          operationId: "searchCatalog",
          summary: "Search chips, modules and dev boards",
          parameters: searchParams,
          responses: {
            "200": {
              description: "A page of results",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["items", "total"],
                    properties: { items: { type: "array", items: summary }, total: { type: "integer" }, nextCursor: { type: "string" } },
                  },
                },
              },
            },
            "400": { $ref: "#/components/responses/BadRequest" },
          },
        },
      },
      "/v1/catalog/items/{id}": {
        // Ids contain a slash (manufacturer/part); it is sent unescaped as part of the path.
        get: {
          operationId: "getCatalogItem",
          summary: "Get one catalog item",
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              description: "Catalog id such as espressif/esp32-s3-wroom-1 (the slash is part of the path), or an exact MPN",
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": {
              description: "The item",
              content: {
                "application/json": {
                  schema: {
                    allOf: [
                      summary,
                      {
                        type: "object",
                        properties: {
                          interfaces: { type: "array", items: { type: "string" } },
                          footprint: {
                            type: "object",
                            properties: {
                              package: { type: "string" },
                              pinCount: { type: "integer" },
                              kicadSymbol: { type: "string" },
                              kicadFootprint: { type: "string" },
                            },
                          },
                          datasheetUrl: { type: "string" },
                          referenceDesigns: { type: "array", items: link },
                          firmware: { type: "array", items: link },
                          pairings: {
                            type: "array",
                            items: { type: "object", properties: { id: { type: "string" }, note: { type: "string" } } },
                          },
                        },
                      },
                    ],
                  },
                },
              },
            },
            "404": { $ref: "#/components/responses/NotFound" },
          },
        },
      },
      "/v1/estimates/board": {
        post: {
          operationId: "estimateBoardCost",
          summary: "Estimate circuit board cost and delivery (not a quote)",
          requestBody: { required: true, content: { "application/json": { schema: js(BoardEstimateInput) } } },
          responses: {
            "200": {
              description: "Estimate with ranges and confidence",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["kind", "isFirmQuote", "cost", "leadTime", "confidence", "disclaimer"],
                    properties: {
                      kind: { type: "string", enum: ["estimate"] },
                      isFirmQuote: { type: "boolean", enum: [false] },
                      modelVersion: { type: "string" },
                      currency: { type: "string", enum: ["USD"] },
                      cost: {
                        type: "object",
                        properties: {
                          total: range,
                          perBoard: range,
                          lines: { type: "array", items: { allOf: [range, { type: "object", properties: { item: { type: "string" } } }] } },
                          excludes: { type: "array", items: { type: "string" } },
                        },
                      },
                      leadTime: {
                        type: "object",
                        properties: {
                          fabricationBusinessDays: { type: "array", items: { type: "integer" } },
                          assemblyBusinessDays: { type: "array", items: { type: "integer" }, nullable: true },
                          shippingBusinessDays: { type: "array", items: { type: "integer" } },
                          totalBusinessDays: { type: "object", properties: { p50: { type: "integer" }, p90: { type: "integer" } } },
                          deliveryDate: {
                            type: "object",
                            properties: { p50: { type: "string", format: "date" }, p90: { type: "string", format: "date" } },
                          },
                        },
                      },
                      confidence: { type: "string", enum: ["low", "medium", "high"] },
                      confidenceReasons: { type: "array", items: { type: "string" } },
                      assumptions: { type: "array", items: { type: "string" } },
                      disclaimer: { type: "string" },
                    },
                  },
                },
              },
            },
            "400": { $ref: "#/components/responses/BadRequest" },
          },
        },
      },
      "/v1/info": {
        get: {
          operationId: "gatewayInfo",
          summary: "Live and upcoming capabilities, payment methods and owner-approval model",
          responses: { "200": { description: "Gateway description", content: { "application/json": { schema: { type: "object" } } } } },
        },
      },
    },
    components: {
      responses: {
        BadRequest: {
          description: "Invalid input",
          content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
        },
        NotFound: {
          description: "Not found",
          content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
        },
      },
      schemas: {
        Error: {
          type: "object",
          required: ["error"],
          properties: { error: { type: "string" }, issues: { type: "array", items: { type: "object" } } },
        },
      },
    },
  };
}
