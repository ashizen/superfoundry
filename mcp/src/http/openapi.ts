import { zodToJsonSchema } from "zod-to-json-schema";
import type { GatewayConfig } from "../core/config.js";
import { CatalogSearchInput } from "../core/schemas.js";
import { BoardEstimateInput } from "../estimate/schema.js";
import { BuildRequest, ManualInput, PlaceOrderInput, QuoteBuildInput, ShoppingListInput } from "../build/schema.js";
import { GATEWAY_DESCRIPTION } from "../core/service.js";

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

const finding = { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, rule: { type: "string" } } };
const stagedPayment = {
  type: "object",
  properties: {
    stage: { type: "string", enum: ["design_deposit", "generic_parts", "custom_fabrication", "assembly_and_shipping"] },
    name: { type: "string" },
    amount: range,
    due: { type: "string" },
    refund: { type: "string" },
    pointOfNoReturn: { type: "boolean" },
  },
};
const tierQuote = {
  type: "object",
  properties: {
    tier: { type: "string", enum: ["off_the_shelf", "custom_board", "product_grade"] },
    name: { type: "string" },
    whatYouGet: { type: "string" },
    meetsReceptionDate: { type: "string", enum: ["yes", "at_risk", "no"], description: "yes: slow-case date is on time. at_risk: only the typical date is." },
    cost: {
      type: "object",
      properties: {
        total: range,
        perUnit: range,
        lines: { type: "array", items: { allOf: [range, { type: "object", properties: { item: { type: "string" }, stage: { type: "string" } } }] } },
      },
    },
    schedule: {
      type: "object",
      properties: {
        windows: {
          type: "array",
          items: { type: "object", properties: { step: { type: "string" }, businessDays: { type: "array", items: { type: "integer" } }, parallel: { type: "boolean" } } },
        },
        totalBusinessDays: { type: "object", properties: { p50: { type: "integer" }, p90: { type: "integer" } } },
        deliveryDate: { type: "object", properties: { p50: { type: "string", format: "date" }, p90: { type: "string", format: "date" } } },
      },
    },
    routing: {
      type: "array",
      description: "Who builds what where",
      items: {
        type: "object",
        properties: { piece: { type: "string" }, who: { type: "string" }, where: { type: "string" }, partner: { type: "string", enum: ["you", "distributor", "not_signed"] } },
      },
    },
    paymentPlan: { type: "array", items: stagedPayment },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
    notes: { type: "array", items: { type: "string" } },
  },
};
const json = (schema: unknown) => ({ "application/json": { schema } });
const postOp = (operationId: string, summary: string, description: string, input: Parameters<typeof zodToJsonSchema>[0], out: unknown, extra: Record<string, unknown> = {}) => ({
  post: {
    operationId,
    summary,
    description,
    requestBody: { required: true, content: json(js(input)) },
    responses: {
      "200": { description: "OK", content: json(out) },
      "400": { $ref: "#/components/responses/BadRequest" },
      "422": { $ref: "#/components/responses/Unprocessable" },
      ...extra,
    },
  },
});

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
      description: `${GATEWAY_DESCRIPTION} The customer's agent designs the product; this API answers how it gets made. The same operations are MCP tools at /mcp. All live endpoints are free and need no key. Money and dates are estimate ranges, not quotes. Scope: https://github.com/ashizen/superfoundry/blob/main/SCOPE.md`,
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
      "/v1/compliance/check": postOp(
        "checkCompliance",
        "Check the compliance path for a build",
        "Home-built (prototype), marketed product (commercial) or blocked, with blockers, requirements, warnings, label text and module grant conditions. Planning aid, not legal advice.",
        BuildRequest,
        {
          type: "object",
          properties: {
            path: { type: "string", enum: ["home_built", "marketed_product", "blocked"] },
            summary: { type: "string" },
            mode: { type: "string" },
            assembledBy: { type: "string", enum: ["self", "partner"] },
            hasRadio: { type: "boolean" },
            blockers: { type: "array", items: finding },
            requirements: { type: "array", items: finding },
            warnings: { type: "array", items: finding },
            labels: { type: "array", items: { type: "string" } },
            grantConditions: { type: "array", items: { type: "object" } },
            disclaimer: { type: "string" },
          },
        },
      ),
      "/v1/quotes/build": postOp(
        "quoteBuild",
        "Quote a build as fidelity tiers against the reception date (estimate)",
        "Three tiers (off_the_shelf, custom_board, product_grade), each with cost range, routing (who builds what where), schedule windows, p50/p90 arrival, whether it makes the reception date, and the staged payment plan.",
        QuoteBuildInput,
        {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["estimate"] },
            isFirmQuote: { type: "boolean", enum: [false] },
            modelVersion: { type: "string" },
            tiers: { type: "array", items: tierQuote },
            recommendation: { type: "object", properties: { tier: { type: "string" }, reason: { type: "string" } } },
            compliance: { type: "object", properties: { path: { type: "string" }, summary: { type: "string" }, blockers: { type: "array", items: finding } } },
            excludes: { type: "array", items: { type: "string" } },
            disclaimer: { type: "string" },
          },
        },
      ),
      "/v1/shopping-list": postOp(
        "makeShoppingList",
        "Make the shopping list (bill of materials) for a tier",
        "Quantities, price ranges, where to buy, certification status and links. Flags items that are not certified catalog parts.",
        ShoppingListInput,
        {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["shopping_list"] },
            lines: { type: "array", items: { type: "object" } },
            total: range,
            notInCatalog: { type: "array", items: { type: "string" } },
            notes: { type: "array", items: { type: "string" } },
          },
        },
      ),
      "/v1/manuals/assembly": postOp(
        "makeAssemblyManual",
        "Make a build-it-yourself assembly manual (prototype mode)",
        "Step-by-step manual with tools, warnings and a compliance page. Answers 422 for commercial mode, mains power or a blocked compliance check.",
        ManualInput,
        {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["assembly_manual"] },
            title: { type: "string" },
            tools: { type: "array", items: { type: "string" } },
            steps: { type: "array", items: { type: "object" } },
            compliancePage: { type: "object", properties: { heading: { type: "string" }, lines: { type: "array", items: { type: "string" } } } },
            markdown: { type: "string" },
          },
        },
      ),
      "/v1/orders": {
        post: {
          operationId: "placeOrder",
          summary: "Place an order (not live: always answers 501)",
          requestBody: { required: false, content: json(js(PlaceOrderInput)) },
          responses: {
            "501": { description: "Ordering is not live; nothing was ordered or charged", content: json({ type: "object", properties: { status: { type: "string" }, placed: { type: "boolean" }, message: { type: "string" } } }) },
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
        Unprocessable: {
          description: "Well-formed but can't be served as asked (unknown part id, or a manual for a blocked build)",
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
