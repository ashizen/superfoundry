/**
 * Checks every FCC and ISED certification claim in data/items against the
 * public registry and writes a report to reports/verify-certs.json.
 *
 *   npm run verify:certs                 # check all, report only
 *   npm run verify:certs -- --write      # also update records
 *   npm run verify:certs -- --only espressif/esp32-s3-wroom-1
 *   npm run verify:certs -- --scheme FCC
 *
 * With --write:
 *   verified      -> status "verified", verifiedAt, verification, url set
 *   mismatch      -> status "mismatch" (a person must review before it's fixed)
 *   inconclusive, blocked, error -> record left as it was
 * A record that is already verified is never downgraded by a failed or
 * blocked lookup; only a clear registry "mismatch" changes it.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defaultDataDir } from "../src/catalog.js";
import type { CatalogItem, Certification } from "../src/types.js";
import { PoliteFetcher } from "./lib/polite-fetch.js";
import { type LookupResult, lookupFcc, lookupIsed } from "./lib/registries.js";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const write = flag("--write");
const only = opt("--only");
const scheme = opt("--scheme")?.toUpperCase();
const dataDir = defaultDataDir();
const reportDir = resolve(opt("--report-dir") ?? join(dataDir, "..", "..", "reports"));

const http = new PoliteFetcher({ minIntervalMs: Number(opt("--interval-ms") ?? 4000) });

interface Row {
  item: string;
  scheme: string;
  id: string;
  before: string;
  result: LookupResult;
  after: string;
}

async function check(c: Certification): Promise<LookupResult | undefined> {
  if (c.scheme === "FCC") return lookupFcc(http, c.id, c.holder);
  if (c.scheme === "ISED") return lookupIsed(http, c.id, c.holder);
  return undefined; // CE has no registry
}

function apply(c: Certification, r: LookupResult): Certification {
  const at = new Date().toISOString();
  const verification = { checkedAt: at, registryUrl: r.registryUrl, method: r.method, ...(r.registryHolder ? { registryHolder: r.registryHolder } : {}), note: r.note };
  if (r.outcome === "verified") return { ...c, status: "verified", verifiedAt: at, url: c.url ?? r.registryUrl, verification };
  if (r.outcome === "mismatch") {
    const { verifiedAt: _drop, ...rest } = c;
    return { ...rest, status: "mismatch", verification };
  }
  return c;
}

async function main() {
  const files = readdirSync(dataDir).filter((f) => f.endsWith(".json")).sort();
  const rows: Row[] = [];
  for (const file of files) {
    const path = join(dataDir, file);
    const record = JSON.parse(readFileSync(path, "utf8")) as CatalogItem & { $schema?: string };
    if (only && record.id !== only) continue;
    let changed = false;
    const next: Certification[] = [];
    for (const c of record.certifications) {
      if (scheme && c.scheme !== scheme) {
        next.push(c);
        continue;
      }
      const r = await check(c);
      if (!r) {
        next.push(c);
        continue;
      }
      const updated = apply(c, r);
      rows.push({ item: record.id, scheme: c.scheme, id: c.id, before: c.status, result: r, after: updated.status });
      console.log(`${r.outcome.padEnd(12)} ${c.scheme.padEnd(4)} ${c.id.padEnd(22)} ${record.id}  ${r.note}`);
      if (JSON.stringify(updated) !== JSON.stringify(c)) changed = true;
      next.push(updated);
    }
    if (write && changed) {
      record.certifications = next;
      record.updatedAt = new Date().toISOString().slice(0, 10);
      writeFileSync(path, JSON.stringify(record, null, 2) + "\n");
    }
  }

  const counts = rows.reduce<Record<string, number>>((acc, r) => ((acc[r.result.outcome] = (acc[r.result.outcome] ?? 0) + 1), acc), {});
  mkdirSync(reportDir, { recursive: true });
  const report = { ranAt: new Date().toISOString(), wrote: write, counts, rows, requests: http.log };
  writeFileSync(join(reportDir, "verify-certs.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(`\n${rows.length} checks: ${JSON.stringify(counts)}. Report: ${join(reportDir, "verify-certs.json")}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
