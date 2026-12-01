import assert from "node:assert/strict";
import { test } from "node:test";
import { isAllowed, parseRobots } from "../scripts/lib/polite-fetch.js";
import { holderToken, judge, parseSearchForm, splitFccId } from "../scripts/lib/registries.js";

test("splitFccId handles 5- and 3-character grantee codes", () => {
  assert.deepEqual(splitFccId("2AC7Z-ESPS3WROOM1"), { grantee: "2AC7Z", product: "-ESPS3WROOM1" });
  assert.deepEqual(splitFccId("XPYNINAB30"), { grantee: "XPY", product: "NINAB30" });
  assert.deepEqual(splitFccId("2ABCB-PICOW"), { grantee: "2ABCB", product: "-PICOW" });
});

test("holderToken picks the distinctive word", () => {
  assert.equal(holderToken("Espressif Systems (Shanghai) Co., Ltd."), "ESPRESSIF");
  assert.equal(holderToken("Murata Manufacturing Co., Ltd."), "MURATA");
  assert.equal(holderToken("u-blox AG"), "U-BLOX");
  assert.equal(holderToken("Raspberry Pi Ltd"), "RASPBERRY");
});

test("robots.txt rules", () => {
  const r = parseRobots("User-agent: *\nDisallow: /private\nAllow: /private/ok\nCrawl-delay: 10\n");
  assert.equal(isAllowed(r, "/public"), true);
  assert.equal(isAllowed(r, "/private/x"), false);
  assert.equal(isAllowed(r, "/private/ok/1"), true);
  assert.equal(r.crawlDelayMs, 10000);
  assert.equal(isAllowed(parseRobots("User-agent: *\nDisallow: /\n"), "/anything"), false);
  assert.equal(isAllowed(parseRobots("User-agent: *\nDisallow:\n"), "/anything"), true);
});

test("judge: verified only with both id and holder", () => {
  const ok = judge("Grantee: Espressif Systems (Shanghai) Co., Ltd. FCC ID 2AC7ZESPS3WROOM1 Grant date 2021", "2AC7Z-ESPS3WROOM1", "Espressif Systems", "u", "m");
  assert.equal(ok.outcome, "verified");
  assert.match(ok.registryHolder ?? "", /Espressif Systems \(Shanghai\) Co\., Ltd/);
  const wrongHolder = judge("Grantee: Someone Else Inc. FCC ID 2AC7ZESPS3WROOM1", "2AC7Z-ESPS3WROOM1", "Espressif Systems", "u", "m");
  assert.equal(wrongHolder.outcome, "mismatch");
  const none = judge("Search for grantee 2AC7Z product -ESPS3WROOM1: No records found", "2AC7Z-ESPS3WROOM1", "Espressif Systems", "u", "m");
  assert.equal(none.outcome, "mismatch");
  const odd = judge("Service temporarily unavailable", "2AC7Z-ESPS3WROOM1", "Espressif Systems", "u", "m");
  assert.equal(odd.outcome, "inconclusive");
});

test("parseSearchForm finds the certification field and hidden inputs", () => {
  const html = `<form id="f" action="/equipmentSearch/searchRadioEquipments?execution=e1s1" method="post">
    <input type="hidden" name="_csrf" value="abc">
    <input type="text" name="certificationNumber" id="certNum">
    <input type="text" name="model">
    <input type="submit" name="_eventId_search" value="Search">
  </form>`;
  const f = parseSearchForm(html, "https://sms-sgs.ic.gc.ca/equipmentSearch/searchRadioEquipments?lang=en")!;
  assert.equal(f.certField, "certificationNumber");
  assert.deepEqual(f.fields, [["_csrf", "abc"]]);
  assert.deepEqual(f.submit, ["_eventId_search", "Search"]);
  assert.equal(f.action, "https://sms-sgs.ic.gc.ca/equipmentSearch/searchRadioEquipments?execution=e1s1");
});

import { applyAttestation } from "../scripts/attest.js";
import { createCatalog } from "../src/index.js";

test("attestation marks one scheme verified with the person's name", () => {
  const item = createCatalog().getSync("raspberrypi/pico-w")!;
  const out = applyAttestation(item, { item: item.id, scheme: "FCC", holder: "Raspberry Pi Ltd" }, "ashizen", new Date("2026-12-01T10:00:00Z"));
  const fcc = out.certifications.find((c) => c.scheme === "FCC")!;
  assert.equal(fcc.status, "verified");
  assert.equal(fcc.verifiedAt, "2026-12-01T10:00:00.000Z");
  assert.match(fcc.verification!.method, /ashizen/);
  assert.equal(out.certifications.find((c) => c.scheme === "ISED")!.status, "unverified");
  assert.equal(out.reviewedBy, "ashizen");
});

test("attestation refuses 'verified' without the registry holder, and records mismatches", () => {
  const item = createCatalog().getSync("raspberrypi/pico-w")!;
  assert.throws(() => applyAttestation(item, { item: item.id, scheme: "ISED" }, "ashizen"));
  const out = applyAttestation(item, { item: item.id, scheme: "ISED", mismatch: "No record for 20953-PICOW" }, "ashizen");
  assert.equal(out.certifications.find((c) => c.scheme === "ISED")!.status, "mismatch");
});
