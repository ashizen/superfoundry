/**
 * Checks that every URL in the catalog still resolves, and for GitHub
 * firmware links reads the repository's license, archive flag and last push
 * from the GitHub REST API. Writes reports/verify-links.json.
 *
 *   npm run verify:links
 *   GITHUB_TOKEN=... npm run verify:links   # higher GitHub API rate limit
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defaultDataDir } from "../src/catalog.js";
import type { CatalogItem } from "../src/types.js";
import { BlockedError, PoliteFetcher, USER_AGENT } from "./lib/polite-fetch.js";

const dataDir = defaultDataDir();
const reportDir = resolve(join(dataDir, "..", "..", "reports"));
const http = new PoliteFetcher({ minIntervalMs: 2000, timeoutMs: 20000 });

interface LinkRow {
  url: string;
  usedBy: string[];
  status: number | string;
  ok: boolean;
  /** The site refused our checker (robots.txt or 401/403/429): not evidence the link is dead. */
  blocked?: boolean;
  github?: { license?: string | null; archived?: boolean; pushedAt?: string; declaredLicense?: string; licenseMatches?: boolean };
}

function collect(items: CatalogItem[]): Map<string, { usedBy: Set<string>; declaredLicense?: string }> {
  const urls = new Map<string, { usedBy: Set<string>; declaredLicense?: string }>();
  const add = (url: string | undefined, by: string, declaredLicense?: string) => {
    if (!url) return;
    const e = urls.get(url) ?? { usedBy: new Set<string>() };
    e.usedBy.add(by);
    if (declaredLicense) e.declaredLicense = declaredLicense;
    urls.set(url, e);
  };
  for (const i of items) {
    add(i.datasheetUrl, `${i.id}#datasheetUrl`);
    add(i.productUrl, `${i.id}#productUrl`);
    i.referenceDesigns.forEach((r) => add(r.url, `${i.id}#referenceDesigns`));
    i.firmware.forEach((f) => add(f.url, `${i.id}#firmware`, f.license));
    i.sources.forEach((s) => add(s.url, `${i.id}#sources`));
    i.certifications.forEach((c) => add(c.claimSource?.url, `${i.id}#certifications.claimSource`));
  }
  return urls;
}

async function githubRepo(url: string) {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/#?]+)/.exec(url);
  if (!m) return undefined;
  const headers: Record<string, string> = { "User-Agent": USER_AGENT, Accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com/repos/${m[1]}/${m[2]}`, { headers });
  if (!res.ok) return { status: res.status };
  const j = (await res.json()) as { license?: { spdx_id?: string } | null; archived?: boolean; pushed_at?: string };
  return { status: res.status, license: j.license?.spdx_id ?? null, archived: j.archived, pushedAt: j.pushed_at };
}

async function main() {
  const items = readdirSync(dataDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(dataDir, f), "utf8")) as CatalogItem);
  const rows: LinkRow[] = [];
  for (const [url, { usedBy, declaredLicense }] of collect(items)) {
    const row: LinkRow = { url, usedBy: [...usedBy].sort(), status: "", ok: false };
    const gh = await githubRepo(url);
    if (gh) {
      row.status = gh.status;
      row.ok = gh.status === 200;
      if ("license" in gh) {
        // NOASSERTION / null = GitHub could not classify the license file: unknown, not a mismatch.
        const known = gh.license && gh.license !== "NOASSERTION";
        const licenseMatches = declaredLicense && known ? declaredLicense === gh.license : undefined;
        row.github = { license: gh.license, archived: gh.archived, pushedAt: gh.pushedAt, declaredLicense, licenseMatches };
      }
    } else {
      try {
        let res = await http.fetch(url, { method: "HEAD" });
        if (res.status === 405 || res.status === 404) res = await http.fetch(url, { method: "GET" }); // some servers reject HEAD
        row.status = res.status;
        row.ok = res.status < 400;
        await res.body?.cancel();
      } catch (e) {
        row.blocked = e instanceof BlockedError;
        row.status = row.blocked ? `blocked: ${e instanceof Error ? e.message : e}` : `error: ${(e as Error).message}`;
      }
    }
    const flagNote = row.github?.licenseMatches === false ? `  license ${row.github.declaredLicense} != ${row.github.license}` : "";
    console.log(`${row.ok ? "ok  " : row.blocked ? "SKIP" : "FAIL"} ${String(row.status).padEnd(4)} ${url}${flagNote}`);
    rows.push(row);
  }
  mkdirSync(reportDir, { recursive: true });
  const failed = rows.filter((r) => !r.ok && !r.blocked);
  const blocked = rows.filter((r) => r.blocked);
  const licenseMismatch = rows.filter((r) => r.github?.licenseMatches === false);
  writeFileSync(
    join(reportDir, "verify-links.json"),
    JSON.stringify({ ranAt: new Date().toISOString(), total: rows.length, failed: failed.length, blocked: blocked.length, licenseMismatch: licenseMismatch.length, rows }, null, 2) + "\n",
  );
  console.log(`\n${rows.length} links, ${failed.length} failed, ${blocked.length} not checked (site refuses automated checks), ${licenseMismatch.length} license mismatches.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
