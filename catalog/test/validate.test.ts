import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { defaultDataDir } from "../src/index.js";
import { validateAll } from "../scripts/validate.js";

test("seed data passes schema and cross-reference checks", () => {
  assert.deepEqual(validateAll(), []);
});

function withEdited(file: string, edit: (j: any) => void): string[] {
  const dir = mkdtempSync(join(tmpdir(), "catalog-"));
  cpSync(defaultDataDir(), dir, { recursive: true });
  const p = join(dir, file);
  const j = JSON.parse(readFileSync(p, "utf8"));
  edit(j);
  writeFileSync(p, JSON.stringify(j));
  return validateAll(dir);
}

test("a 'verified' certification without registry evidence is rejected", () => {
  const errs = withEdited("espressif.esp32-s3-wroom-1.json", (j) => (j.certifications[0].status = "verified"));
  assert.ok(errs.some((e) => e.includes("verifiedAt") || e.includes("verification")), errs.join("\n"));
});

test("dangling pairing ids are rejected", () => {
  const errs = withEdited("espressif.esp32-s3-wroom-1.json", (j) => j.pairings.push({ id: "acme/ghost", note: "x" }));
  assert.ok(errs.some((e) => e.includes("acme/ghost")));
});

test("stored stock is rejected", () => {
  const errs = withEdited("bosch.bme280.json", (j) => (j.stock = [{ distributor: "x", qty: 1, unitPriceUsd: 1, checkedAt: "2026-01-01" }]));
  assert.ok(errs.length > 0);
});

test("certification on a bare chip is rejected", () => {
  const errs = withEdited("espressif.esp32-s3.json", (j) => j.certifications.push({ scheme: "FCC", id: "2AC7Z-X", status: "unverified" }));
  assert.ok(errs.some((e) => e.includes("bare chips")));
});

test("ISED id must match its company number", () => {
  const errs = withEdited("murata.type-1dx.json", (j) => (j.certifications[1].id = "9999A-LB1DX"));
  assert.ok(errs.some((e) => e.includes("company number")));
});
