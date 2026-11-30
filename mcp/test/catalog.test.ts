import { describe, expect, it } from "vitest";
import { createFixtureCatalog, createMemoryCatalog, FIXTURE_ITEMS, type CatalogItem } from "../src/catalog/index.js";
import { GatewayService } from "../src/core/service.js";

const config = { publicUrl: "https://gw.test", version: "0.0.0-test" };

describe("fixture catalog", () => {
  it("finds Wi-Fi modules by text", async () => {
    const page = await createFixtureCatalog().search({ text: "wifi module", kind: "module" });
    expect(page.items.map((i) => i.id)).toContain("espressif-esp32-s3-wroom-1");
  });

  it("marks every fixture certification as unverified", () => {
    for (const item of FIXTURE_ITEMS) for (const c of item.certifications) expect(c.status).toBe("unverified");
  });

  it("returns nothing for certified=true when nothing is verified", async () => {
    const page = await createFixtureCatalog().search({ certified: true });
    expect(page.items).toHaveLength(0);
  });

  it("pages with a cursor", async () => {
    const cat = createFixtureCatalog();
    const p1 = await cat.search({ limit: 3 });
    expect(p1.items).toHaveLength(3);
    expect(p1.nextCursor).toBe("3");
    const p2 = await cat.search({ limit: 3, cursor: p1.nextCursor });
    expect(p2.items[0].id).not.toBe(p1.items[0].id);
  });

  it("pairings point at real ids", () => {
    const ids = new Set(FIXTURE_ITEMS.map((i) => i.id));
    for (const item of FIXTURE_ITEMS) for (const p of item.pairings) expect(ids.has(p.id)).toBe(true);
  });
});

describe("region filter", () => {
  const verified: CatalogItem = {
    ...FIXTURE_ITEMS[0],
    id: "verified-one",
    certifications: [
      { scheme: "FCC", id: "X", status: "verified", verifiedAt: "2026-11-01" },
      { scheme: "ISED", id: "Y", status: "unverified" },
    ],
  };
  const cat = createMemoryCatalog([verified]);

  it("matches only verified certs for the region", async () => {
    expect((await cat.search({ region: "US" })).items).toHaveLength(1);
    expect((await cat.search({ region: "CA" })).items).toHaveLength(0);
  });

  it("service adds plain-language notes", async () => {
    const svc = new GatewayService({ catalog: cat, config });
    const item = await svc.getCatalogItem({ id: "verified-one" });
    expect(item!.certifications[0].note).toMatch(/Verified against the FCC registry on 2026-11-01/);
    expect(item!.certifications[1].note).toMatch(/not yet verified/);
  });
});
