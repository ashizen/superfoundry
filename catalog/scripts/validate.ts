/**
 * Checks every record in data/items against the JSON schema plus rules the
 * schema can't express (file names, cross-references, certification id shape).
 * Exits non-zero on any problem. Usage: npm run validate
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { defaultDataDir } from "../src/catalog.js";
import { schemaPath } from "../src/index.js";
import type { CatalogItem } from "../src/types.js";

export function validateAll(dataDir = defaultDataDir()): string[] {
  const ajv = new Ajv2020.default({ allErrors: true, strict: false });
  addFormats.default(ajv);
  const validate = ajv.compile(JSON.parse(readFileSync(schemaPath(), "utf8")));

  const errors: string[] = [];
  const items: [string, CatalogItem][] = [];
  for (const file of readdirSync(dataDir).filter((f) => f.endsWith(".json")).sort()) {
    let data: CatalogItem;
    try {
      data = JSON.parse(readFileSync(join(dataDir, file), "utf8"));
    } catch (e) {
      errors.push(`${file}: invalid JSON (${(e as Error).message})`);
      continue;
    }
    if (!validate(data)) {
      for (const err of validate.errors ?? []) errors.push(`${file}: ${err.instancePath || "/"} ${err.message}`);
      continue;
    }
    items.push([file, data]);
  }

  const ids = new Set<string>();
  for (const [file, item] of items) {
    if (ids.has(item.id)) errors.push(`${file}: duplicate id ${item.id}`);
    ids.add(item.id);
    const expected = item.id.replace("/", ".") + ".json";
    if (file !== expected) errors.push(`${file}: file name should be ${expected}`);
  }

  for (const [file, item] of items) {
    if (item.chip && !ids.has(item.chip)) errors.push(`${file}: chip ${item.chip} is not in the catalog`);
    for (const p of item.pairings) {
      if (!ids.has(p.id)) errors.push(`${file}: pairing ${p.id} is not in the catalog`);
      if (p.id === item.id) errors.push(`${file}: pairs with itself`);
    }
    for (const c of item.certifications) {
      if (c.granteeCode && c.scheme === "ISED" && !c.id.startsWith(c.granteeCode + "-"))
        errors.push(`${file}: ISED id ${c.id} does not start with company number ${c.granteeCode}`);
      if (c.granteeCode && c.scheme === "FCC" && !c.id.replace(/-/g, "").startsWith(c.granteeCode))
        errors.push(`${file}: FCC id ${c.id} does not start with grantee code ${c.granteeCode}`);
    }
    if (item.kind === "chip" && item.certifications.some((c) => c.scheme !== "CE"))
      errors.push(`${file}: bare chips cannot hold FCC/ISED modular grants; certify the module or board instead`);
  }
  return errors;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const errors = validateAll();
  if (errors.length) {
    console.error(errors.join("\n"));
    console.error(`\n${errors.length} problem(s).`);
    process.exit(1);
  }
  console.log("All catalog records are valid.");
}
