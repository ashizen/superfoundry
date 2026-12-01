import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { type NextFunction, type Request, type Response } from "express";
import { ZodError } from "zod";
import type { GatewayConfig } from "../core/config.js";
import type { GatewayService } from "../core/service.js";
import { createMcpServer } from "../mcp/server.js";
import { foundryManifest, llmsTxt, mcpServerCard } from "./discovery.js";
import { buildOpenApi } from "./openapi.js";
import { RequestError } from "../build/parts.js";

/** Turn query-string values into the types the zod schemas expect. */
function parseSearchQuery(q: Request["query"]) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(q)) {
    if (typeof v !== "string" || v === "") continue;
    if (k === "limit") out[k] = Number(v);
    else if (k === "interfaces") out[k] = v.split(",").map((s) => s.trim()).filter(Boolean);
    else if (k === "certified") out[k] = v === "true" || v === "1";
    else out[k] = v;
  }
  return out;
}

export function createApp(service: GatewayService, config: GatewayConfig) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb" }));

  // Open CORS: every endpoint is public and read-only.
  app.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID");
    res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
    if (req.method === "OPTIONS") return void res.sendStatus(204);
    next();
  });

  // MCP over Streamable HTTP, stateless: a fresh server per request, no session to keep.
  app.post("/mcp", async (req, res) => {
    const server = createMcpServer(service, config.version);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
      }
      console.error("mcp error", err);
    }
  });
  const methodNotAllowed = (_req: Request, res: Response) =>
    void res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. This server is stateless; use POST." }, id: null });
  app.get("/mcp", methodNotAllowed);
  app.delete("/mcp", methodNotAllowed);

  // REST
  app.get("/v1/catalog/search", async (req, res, next) => {
    try {
      res.json(await service.searchCatalog(parseSearchQuery(req.query)));
    } catch (e) {
      next(e);
    }
  });

  // Ids look like "espressif/esp32-s3-wroom-1", so the id spans path segments.
  app.get("/v1/catalog/items/*id", async (req, res, next) => {
    try {
      const raw = (req.params as { id: string | string[] }).id;
      const id = Array.isArray(raw) ? raw.join("/") : raw;
      const item = await service.getCatalogItem({ id });
      if (!item) return void res.status(404).json({ error: `No catalog item with id "${id}"` });
      res.json(item);
    } catch (e) {
      next(e);
    }
  });

  app.post("/v1/estimates/board", (req, res, next) => {
    try {
      res.json(service.estimateBoard(req.body));
    } catch (e) {
      next(e);
    }
  });

  const post = (path: string, fn: (body: unknown) => unknown) =>
    app.post(path, async (req, res, next) => {
      try {
        res.json(await fn(req.body));
      } catch (e) {
        next(e);
      }
    });
  post("/v1/compliance/check", (b) => service.checkCompliance(b));
  post("/v1/quotes/build", (b) => service.quoteBuild(b));
  post("/v1/shopping-list", (b) => service.makeShoppingList(b));
  post("/v1/manuals/assembly", (b) => service.makeAssemblyManual(b));
  app.post("/v1/orders", (req, res, next) => {
    try {
      res.status(501).json(service.placeOrder(req.body ?? {}));
    } catch (e) {
      next(e);
    }
  });

  app.get("/v1/info", (_req, res) => void res.json(service.info()));

  // Discovery
  const openapi = buildOpenApi(config);
  app.get("/openapi.json", (_req, res) => void res.json(openapi));
  app.get("/llms.txt", (_req, res) => void res.type("text/plain; charset=utf-8").send(llmsTxt(config)));
  app.get("/.well-known/foundry.json", (_req, res) => void res.json(foundryManifest(config)));
  app.get("/.well-known/mcp.json", (_req, res) => void res.json(mcpServerCard(config)));
  app.get("/healthz", (_req, res) => void res.json({ ok: true }));
  app.get("/", (_req, res) =>
    void res.json({
      name: "Foundry Gateway",
      mcp: `${config.publicUrl}/mcp`,
      openapi: `${config.publicUrl}/openapi.json`,
      llmsTxt: `${config.publicUrl}/llms.txt`,
    }),
  );

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      return void res.status(400).json({ error: "Invalid input", issues: err.issues });
    }
    if (err instanceof RequestError) {
      return void res.status(422).json({ error: err.message });
    }
    if (err && typeof err === "object" && "type" in err && (err as { type: string }).type === "entity.parse.failed") {
      return void res.status(400).json({ error: "Body is not valid JSON" });
    }
    console.error(err);
    res.status(500).json({ error: "Internal error" });
  });

  return app;
}
