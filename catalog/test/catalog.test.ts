import assert from "node:assert/strict";
import { test } from "node:test";
import { Catalog, createCatalog, get, isCertifiedFor, search, type CatalogItem } from "../src/index.js";

const catalog = createCatalog();

test("loads the seed records", () => {
  assert.ok(catalog.all().length >= 30);
});

test("get by id and by MPN", async () => {
  const byId = await get("espressif/esp32-s3-wroom-1");
  assert.equal(byId?.mpn, "ESP32-S3-WROOM-1");
  const byMpn = await get("esp32-s3-wroom-1");
  assert.equal(byMpn?.id, "espressif/esp32-s3-wroom-1");
  assert.equal(await get("nope/nothing"), null);
});

test("text search ranks the exact part first", async () => {
  const r = await search({ text: "ESP32-S3-WROOM-1" });
  assert.equal(r.items[0].id, "espressif/esp32-s3-wroom-1");
});

test("multi-word text search requires every term", async () => {
  const r = await search({ text: "nordic module" });
  assert.ok(r.items.length === 0 || r.items.every((i) => /nordic/i.test(JSON.stringify(i))));
  const ble = await search({ text: "ble thread" });
  assert.ok(ble.items.some((i) => i.id === "nordic/nrf52840"));
});

test("filters: kind, radio, interfaces, manufacturer", async () => {
  const modules = await search({ kind: "module", radio: "wifi", limit: 100 });
  assert.ok(modules.items.length > 0);
  assert.ok(modules.items.every((i) => i.kind === "module"));
  const i2c = await search({ interfaces: ["i2c", "spi"], kind: "chip", limit: 100 });
  assert.ok(i2c.items.some((i) => i.id === "bosch/bme280"));
  const ublox = await search({ manufacturer: "u-blox", limit: 100 });
  assert.ok(ublox.items.length >= 3 && ublox.items.every((i) => i.manufacturer === "u-blox"));
});

test("certified filter only counts registry-verified certifications", async () => {
  const unverifiedOnly = catalog.all().every((i) => i.certifications.every((c) => c.status !== "verified"));
  const certified = await search({ certified: true, region: "US", limit: 100 });
  for (const s of certified.items) assert.ok(s.certifiedRegions.includes("US"));
  if (unverifiedOnly) assert.equal(certified.total, 0);
});

test("verified vs unverified vs declared", () => {
  const base = catalog.getSync("espressif/esp32-c3-mini-1")!;
  const verified: CatalogItem = {
    ...base,
    certifications: [
      { ...base.certifications[0], status: "verified", verifiedAt: "2026-11-30T00:00:00Z", verification: { checkedAt: "2026-11-30T00:00:00Z", registryUrl: "https://example.gov", method: "test" } },
      { ...base.certifications[1], status: "unverified" },
      { scheme: "CE", id: "DoC-1", status: "declared", url: "https://example.com/doc.pdf" },
    ],
  };
  assert.equal(isCertifiedFor(verified, "US"), true);
  assert.equal(isCertifiedFor(verified, "CA"), false);
  assert.equal(isCertifiedFor(verified, "EU"), true);
  const c = new Catalog([verified]);
  assert.equal(c.searchSync({ certified: true, region: "CA" }).total, 0);
  assert.equal(c.searchSync({ certified: true, region: "US" }).total, 1);
  assert.deepEqual(c.searchSync({}).items[0].certifiedRegions, ["US", "EU"]);
});

test("cursor pagination covers every result once", async () => {
  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await search({ limit: 7, cursor });
    seen.push(...page.items.map((i) => i.id));
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(seen.length, catalog.all().length);
  assert.equal(new Set(seen).size, seen.length);
});

test("pairings resolve to catalog records", () => {
  const p = catalog.pairingsOf("raspberrypi/pico-w").map((x) => x.item.id);
  assert.ok(p.includes("infineon/cyw43439"));
  assert.ok(p.includes("raspberrypi/rp2040"));
});

test("no record stores distributor stock", () => {
  for (const i of catalog.all()) assert.ok(!i.stock || i.stock.length === 0, i.id);
});

test("whole-phrase match beats partial", async () => {
  const r = await search({ text: "pico w" });
  assert.equal(r.items[0].id, "raspberrypi/pico-w");
});
