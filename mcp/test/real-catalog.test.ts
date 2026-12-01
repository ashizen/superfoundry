import { describe, expect, it } from "vitest";
import { createGateway, defaultCatalog } from "../src/gateway.js";

const config = { publicUrl: "https://gw.test", version: "0.0.0-test" };

describe("real Foundry Catalog", () => {
  const { service } = createGateway({ catalog: defaultCatalog({}), config });

  it("is the default when FOUNDRY_CATALOG is unset", async () => {
    const page = await service.searchCatalog({ limit: 1 });
    expect(page.total).toBeGreaterThan(8);
  });

  it("finds Wi-Fi modules and labels unchecked certifications", async () => {
    const page = await service.searchCatalog({ text: "wifi", kind: "module" });
    expect(page.items.length).toBeGreaterThan(0);
    for (const item of page.items)
      for (const c of item.certifications) {
        if (c.status === "unverified") expect(c.note).toMatch(/not yet verified/);
        if (c.status === "verified") expect(c.note).toMatch(/^Verified against/);
      }
  });

  it("gets a record by id", async () => {
    const item = await service.getCatalogItem({ id: "espressif/esp32-s3-wroom-1" });
    expect(item?.mpn).toBe("ESP32-S3-WROOM-1");
  });

  it("returns only certified items for a region", async () => {
    const page = await service.searchCatalog({ region: "US", limit: 50 });
    for (const item of page.items) expect(item.certifiedRegions).toContain("US");
  });
});
