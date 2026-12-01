/**
 * Lists the FCC grants held by a module maker's grantee code(s) and writes
 * them as review candidates. It never edits data/items: a person (or a
 * reviewed pipeline step) turns a candidate into a record.
 *
 *   npm run ingest:fcc -- 2AC7Z            # Espressif
 *   npm run ingest:fcc -- 2AC7Z XPY VPY    # Espressif, u-blox, Murata
 *
 * Output: reports/fcc-candidates-<code>.json, one entry per FCC ID found,
 * with the matching catalog record if one already exists.
 *
 * Known grantee codes for the seed makers: Espressif 2AC7Z, u-blox XPY,
 * Murata VPY, Raspberry Pi 2ABCB, Raytac SH6.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createCatalog, defaultDataDir } from "../src/catalog.js";
import { PoliteFetcher, htmlToText } from "./lib/polite-fetch.js";
import { FCC_SEARCH_URL } from "./lib/registries.js";

const codes = process.argv.slice(2).filter((a) => !a.startsWith("--")).map((c) => c.toUpperCase());
if (codes.length === 0) {
  console.error("Usage: npm run ingest:fcc -- <grantee code> [more codes]");
  process.exit(2);
}

const http = new PoliteFetcher({ minIntervalMs: 5000 });
const catalog = createCatalog();
const reportDir = resolve(join(defaultDataDir(), "..", "..", "reports"));

/** FCC IDs for a grantee: the grantee code followed by a product code (letters, digits, dashes). */
export function extractFccIds(text: string, grantee: string): string[] {
  const re = new RegExp(`\\b${grantee}[-A-Z0-9]{1,14}\\b`, "g");
  return [...new Set(text.toUpperCase().match(re) ?? [])].filter((id) => id !== grantee).sort();
}

async function main() {
  mkdirSync(reportDir, { recursive: true });
  const existing = new Map<string, string>();
  for (const item of catalog.all())
    for (const c of item.certifications) if (c.scheme === "FCC") existing.set(c.id.replace(/-/g, "").toUpperCase(), item.id);

  for (const code of codes) {
    const out: { fccId: string; catalogId?: string }[] = [];
    let pages = 0;
    let fetchfrom = 0;
    const pageSize = 100;
    // Page through results; stop at 20 pages (2,000 grants) as a safety cap.
    while (pages < 20) {
      const body = new URLSearchParams({ grantee_code: code, calledFromFrame: "N", show_records: String(pageSize), fetchfrom: String(fetchfrom) });
      const res = await http.fetch(FCC_SEARCH_URL, { method: "POST", body: body.toString(), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
      const text = htmlToText(await res.text());
      const ids = extractFccIds(text, code);
      const fresh = ids.filter((id) => !out.some((o) => o.fccId === id));
      for (const id of fresh) out.push({ fccId: id, catalogId: existing.get(id.replace(/-/g, "")) });
      pages++;
      if (fresh.length === 0 || ids.length < pageSize / 2) break;
      fetchfrom += pageSize;
    }
    const file = join(reportDir, `fcc-candidates-${code}.json`);
    writeFileSync(
      file,
      JSON.stringify(
        {
          granteeCode: code,
          ranAt: new Date().toISOString(),
          source: FCC_SEARCH_URL,
          note: "Candidates only. Confirm each grant (device, antenna conditions) before adding a record.",
          candidates: out,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(`${code}: ${out.length} FCC IDs (${out.filter((o) => o.catalogId).length} already in catalog) -> ${file}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
