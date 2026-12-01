/**
 * Records a person's manual registry check of certification claims.
 *
 * Why this exists: the FCC EAS site refuses automated clients (HTTP 403) and
 * ISED's robots.txt disallows automated use of the REL search. We don't work
 * around either. A person looks each ID up in the official search page and
 * this script records what they saw, under their name.
 *
 *   npm run attest -- checklist                  # print the lookup list (markdown) for unverified claims
 *   npm run attest -- record --by <github-login> --item <id> --scheme FCC|ISED \
 *        --holder "<holder as the registry shows it>" [--note "..."]
 *   npm run attest -- record --by <login> --item <id> --scheme FCC --mismatch "what the registry showed"
 *   npm run attest -- record --by <login> --from attestations.json
 *
 * attestations.json: [{ "item": "...", "scheme": "FCC", "holder": "...", "note": "..." }
 *                     | { "item": "...", "scheme": "ISED", "mismatch": "..." }, ...]
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultDataDir } from "../src/catalog.js";
import type { CatalogItem, Certification } from "../src/types.js";
import { splitFccId } from "./lib/registries.js";

export const FCC_HUMAN_SEARCH = "https://apps.fcc.gov/oetcf/eas/reports/GenericSearch.cfm";
export const ISED_HUMAN_SEARCH = "https://sms-sgs.ic.gc.ca/equipmentSearch/searchRadioEquipments?lang=en_CA";

export interface Attestation {
  item: string;
  scheme: "FCC" | "ISED";
  holder?: string;
  note?: string;
  mismatch?: string;
}

const dataDir = defaultDataDir();
const fileFor = (id: string) => join(dataDir, id.replace("/", ".") + ".json");

function load(id: string): CatalogItem {
  return JSON.parse(readFileSync(fileFor(id), "utf8"));
}

/** Applies one person's attestation to a record in memory. */
export function applyAttestation(item: CatalogItem, a: Attestation, by: string, now = new Date()): CatalogItem {
  const at = now.toISOString();
  let hit = false;
  const certifications = item.certifications.map((c): Certification => {
    if (c.scheme !== a.scheme) return c;
    hit = true;
    const registryUrl = a.scheme === "FCC" ? FCC_HUMAN_SEARCH : ISED_HUMAN_SEARCH;
    const method = `manual lookup in the official ${a.scheme === "FCC" ? "FCC EAS" : "ISED REL"} search by ${by}`;
    if (a.mismatch) {
      const { verifiedAt: _v, ...rest } = c;
      return { ...rest, status: "mismatch", verification: { checkedAt: at, registryUrl, method, note: a.mismatch } };
    }
    if (!a.holder) throw new Error(`${item.id} ${a.scheme}: --holder (as the registry shows it) is required to mark verified`);
    return {
      ...c,
      status: "verified",
      verifiedAt: at,
      verification: { checkedAt: at, registryUrl, method, registryHolder: a.holder, ...(a.note ? { note: a.note } : {}) },
    };
  });
  if (!hit) throw new Error(`${item.id} has no ${a.scheme} certification`);
  return { ...item, certifications, updatedAt: at.slice(0, 10), reviewedBy: by };
}

function checklist(): string {
  const lines = [
    "# Certification lookups to do by hand",
    "",
    `FCC: open ${FCC_HUMAN_SEARCH}, enter the Grantee Code and Product Code, and check the grantee name and the device.`,
    `ISED: open ${ISED_HUMAN_SEARCH}, search by Certification Number, and check the company name and model.`,
    "",
    "| Item | Scheme | ID | Grantee / company code | Product code | Expected holder | Result |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const f of readdirSync(dataDir).filter((x) => x.endsWith(".json")).sort()) {
    const item = JSON.parse(readFileSync(join(dataDir, f), "utf8")) as CatalogItem;
    for (const c of item.certifications) {
      if (c.status === "verified" || c.scheme === "CE") continue;
      const parts = c.scheme === "FCC" ? splitFccId(c.id) : { grantee: c.id.split("-")[0], product: c.id.split("-").slice(1).join("-") };
      lines.push(`| ${item.id} | ${c.scheme} | ${c.id} | ${parts.grantee} | ${parts.product} | ${c.holder ?? ""} | |`);
    }
  }
  return lines.join("\n") + "\n";
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = (n: string) => {
    const i = rest.indexOf(n);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  if (cmd === "checklist") {
    process.stdout.write(checklist());
    return;
  }
  if (cmd !== "record") {
    console.error("Usage: attest checklist | attest record --by <login> (--item <id> --scheme FCC|ISED (--holder <name> | --mismatch <note>) | --from <file.json>)");
    process.exit(2);
  }
  const by = opt("--by");
  if (!by) throw new Error("--by <github-login> is required: attestations are made by a named person");
  const list: Attestation[] = opt("--from")
    ? JSON.parse(readFileSync(opt("--from")!, "utf8"))
    : [{ item: opt("--item")!, scheme: opt("--scheme")!.toUpperCase() as "FCC" | "ISED", holder: opt("--holder"), note: opt("--note"), mismatch: opt("--mismatch") }];
  for (const a of list) {
    const updated = applyAttestation(load(a.item), a, by);
    writeFileSync(fileFor(a.item), JSON.stringify(updated, null, 2) + "\n");
    console.log(`${a.mismatch ? "mismatch" : "verified"}  ${a.scheme}  ${a.item}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
