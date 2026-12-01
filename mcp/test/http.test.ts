import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGateway } from "../src/gateway.js";
import { createApp } from "../src/http/app.js";

let server: Server;
let base: string;

beforeAll(async () => {
  const { service, config } = createGateway({ config: { publicUrl: "https://gw.test", version: "0.0.0-test" } });
  server = createApp(service, config).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("REST", () => {
  it("searches", async () => {
    const r = await fetch(`${base}/v1/catalog/search?text=esp32&limit=2`);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.items).toHaveLength(2);
    expect(body.items[0].certifications[0].note).toMatch(/not yet verified/);
  });

  it("gets an item and 404s on unknown", async () => {
    expect((await fetch(`${base}/v1/catalog/items/raspberrypi/rp2040`)).status).toBe(200);
    expect((await fetch(`${base}/v1/catalog/items/nope`)).status).toBe(404);
  });

  it("estimates and validates", async () => {
    const ok = await fetch(`${base}/v1/estimates/board`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ quantity: 10, widthMm: 50, heightMm: 40 }),
    });
    expect(ok.status).toBe(200);
    expect((await ok.json()).isFirmQuote).toBe(false);
    const bad = await fetch(`${base}/v1/estimates/board`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ quantity: -1 }),
    });
    expect(bad.status).toBe(400);
  });

  it("serves the build endpoints", async () => {
    const body = (extra: object) => ({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "prototype", parts: [{ id: "espressif/esp32-s3-wroom-1" }], ...extra }),
    });
    const c = await fetch(`${base}/v1/compliance/check`, body({}));
    expect((await c.json()).path).toBe("home_built");
    const q = await fetch(`${base}/v1/quotes/build`, body({ receptionDate: "2099-01-01" }));
    expect((await q.json()).tiers).toHaveLength(3);
    const l = await fetch(`${base}/v1/shopping-list`, body({}));
    expect((await l.json()).kind).toBe("shopping_list");
    const m = await fetch(`${base}/v1/manuals/assembly`, body({ power: "mains" }));
    expect(m.status).toBe(422);
    const unknown = await fetch(`${base}/v1/compliance/check`, body({ parts: [{ id: "nope/x" }] }));
    expect(unknown.status).toBe(422);
    const o = await fetch(`${base}/v1/orders`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(o.status).toBe(501);
  });

  it("serves discovery documents", async () => {
    const spec = await (await fetch(`${base}/openapi.json`)).json();
    expect(Object.keys(spec.paths)).toEqual([
      "/v1/catalog/search",
      "/v1/catalog/items/{id}",
      "/v1/estimates/board",
      "/v1/compliance/check",
      "/v1/quotes/build",
      "/v1/shopping-list",
      "/v1/manuals/assembly",
      "/v1/orders",
      "/v1/info",
    ]);
    expect(spec.servers[0].url).toBe("https://gw.test");
    const llms = await (await fetch(`${base}/llms.txt`)).text();
    expect(llms).toMatch(/^# Foundry Gateway/);
    expect(llms).toContain("https://gw.test/mcp");
    expect(llms).toContain("quote_build");
    expect(llms).toMatch(/receptionDate/);
    const manifest = await (await fetch(`${base}/.well-known/foundry.json`)).json();
    expect(manifest.account.required).toBe(false);
    const card = await (await fetch(`${base}/.well-known/mcp.json`)).json();
    expect(card.endpoints[0].url).toBe("https://gw.test/mcp");
  });
});

describe("MCP over HTTP", () => {
  it("lists and calls tools with no auth", async () => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "check_compliance",
      "estimate_board_cost",
      "gateway_info",
      "get_catalog_item",
      "make_assembly_manual",
      "make_shopping_list",
      "place_order",
      "quote_build",
      "search_catalog",
    ]);

    const quote = await client.callTool({
      name: "quote_build",
      arguments: { mode: "prototype", parts: [{ id: "espressif/esp32-s3-wroom-1" }], receptionDate: "2099-01-01" },
    });
    expect(quote.isError).toBeFalsy();
    expect((quote.content as { text: string }[])[0].text).toMatch(/^ESTIMATE \(not a quote\)\. Off-the-shelf/);

    const order = await client.callTool({ name: "place_order", arguments: {} });
    expect((order.structuredContent as { placed: boolean }).placed).toBe(false);

    const est = await client.callTool({
      name: "estimate_board_cost",
      arguments: { quantity: 10, widthMm: 50, heightMm: 40, assembly: { uniqueParts: 12, smtJointsPerBoard: 80, partsCostPerBoardUsd: 3 } },
    });
    expect(est.isError).toBeFalsy();
    expect((est.content as { text: string }[])[0].text).toMatch(/^ESTIMATE \(not a quote\)/);
    expect((est.structuredContent as { kind: string }).kind).toBe("estimate");

    const search = await client.callTool({ name: "search_catalog", arguments: { text: "bluetooth", kind: "module" } });
    expect(JSON.stringify(search.structuredContent)).toContain("raytac/mdbt50q-1mv2");

    const missing = await client.callTool({ name: "get_catalog_item", arguments: { id: "nope" } });
    expect(missing.isError).toBe(true);

    const bad = await client.callTool({ name: "estimate_board_cost", arguments: { quantity: 0, widthMm: 1, heightMm: 1 } });
    expect(bad.isError).toBe(true);
    await client.close();
  });
});
