/**
 * Lookups against the public US and Canadian radio certification registries.
 *
 * FCC: Equipment Authorization System (EAS) generic search, apps.fcc.gov.
 * ISED: Radio Equipment List (REL) search, sms-sgs.ic.gc.ca.
 *
 * Both are public, logged-out search pages. We send one query per
 * certification, slowly, identify ourselves, and honour robots.txt and any
 * block (see polite-fetch.ts). Results are "verified" only when the registry
 * page shows the ID and the expected holder; an unexpected page shape gives
 * "inconclusive" (record stays unverified), never a guess.
 */
import { BlockedError, PoliteFetcher, htmlToText } from "./polite-fetch.js";

export type LookupOutcome = "verified" | "mismatch" | "inconclusive" | "blocked" | "error";

export interface LookupResult {
  outcome: LookupOutcome;
  registryUrl: string;
  method: string;
  registryHolder?: string;
  note: string;
  /** Short text excerpt around the match, kept in the run report for review. */
  evidence?: string;
  /** Debug detail for adapting to registry page changes (report only). */
  debug?: Record<string, unknown>;
}

export const FCC_SEARCH_URL = "https://apps.fcc.gov/oetcf/eas/reports/GenericSearchResult.cfm?RequestTimeout=500";
export const ISED_SEARCH_URL = "https://sms-sgs.ic.gc.ca/equipmentSearch/searchRadioEquipments?lang=en";

const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Splits an FCC ID into grantee code and product code. Grantee codes issued
 * since 2009 are 5 characters and start with "2"; older ones are 3 characters.
 * The product code keeps any leading dash (e.g. "2AC7Z" + "-ESPS3WROOM1").
 */
export function splitFccId(fccId: string): { grantee: string; product: string } {
  const id = fccId.trim().toUpperCase();
  const n = id.startsWith("2") ? 5 : 3;
  return { grantee: id.slice(0, n), product: id.slice(n) };
}

/** The distinctive word of a holder name used to confirm the registry row ("Espressif Systems ..." -> "ESPRESSIF"). */
export function holderToken(holder: string | undefined): string | undefined {
  if (!holder) return undefined;
  const words = holder.split(/[\s,.()]+/).filter((w) => w.length >= 4 && !/^(the|corp|corporation|company|limited|systems|manufacturing)$/i.test(w));
  return words[0]?.toUpperCase();
}

function excerpt(text: string, needle: string, radius = 160): string | undefined {
  const i = text.toUpperCase().indexOf(needle.toUpperCase());
  if (i < 0) return undefined;
  return text.slice(Math.max(0, i - radius), i + needle.length + radius);
}

const NO_RESULTS = /no (matching )?records? (were )?found|no results|0 records|aucun r[ée]sultat|no equipment found/i;

export async function lookupFcc(http: PoliteFetcher, fccId: string, holder?: string): Promise<LookupResult> {
  const { grantee, product } = splitFccId(fccId);
  const method = "FCC EAS generic search by grantee code + product code";
  const form = new URLSearchParams({
    grantee_code: grantee,
    product_code: product,
    calledFromFrame: "N",
    show_records: "25",
    fetchfrom: "0",
  });
  const registryUrl = `${FCC_SEARCH_URL}&grantee_code=${encodeURIComponent(grantee)}&product_code=${encodeURIComponent(product)}`;
  try {
    const res = await http.fetch(FCC_SEARCH_URL, {
      method: "POST",
      body: form.toString(),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    const html = await res.text();
    const text = htmlToText(html);
    if (!res.ok) return { outcome: "error", registryUrl, method, note: `HTTP ${res.status}`, debug: { head: text.slice(0, 400) } };
    return judge(text, fccId, holder, registryUrl, method, { grantee, product });
  } catch (e) {
    return failure(e, registryUrl, method);
  }
}

export function judge(
  text: string,
  certId: string,
  holder: string | undefined,
  registryUrl: string,
  method: string,
  parts?: { grantee: string; product: string },
): LookupResult {
  const pageCompact = compact(text);
  const idFound =
    pageCompact.includes(compact(certId)) ||
    (parts !== undefined && text.toUpperCase().includes(parts.grantee) && pageCompact.includes(compact(parts.product)));
  const token = holderToken(holder);
  const holderFound = token ? text.toUpperCase().includes(token) : false;
  const evidence = excerpt(text, token ?? certId) ?? excerpt(text, parts?.product ?? certId);
  // Check "no results" first: result pages often echo the query back.
  if (NO_RESULTS.test(text)) {
    return { outcome: "mismatch", registryUrl, method, note: `Registry search returned no record for ${certId}.`, evidence: text.slice(0, 300) };
  }
  if (idFound && holderFound) {
    return { outcome: "verified", registryUrl, method, registryHolder: guessHolder(text, token!), note: `Registry lists ${certId} under ${token}.`, evidence };
  }
  if (idFound && !holderFound) {
    return { outcome: "mismatch", registryUrl, method, note: `Registry lists ${certId} but not under the expected holder (${holder ?? "none given"}).`, evidence };
  }
  return { outcome: "inconclusive", registryUrl, method, note: "Registry page did not show the ID or a clear no-results message; page shape may have changed.", debug: { head: text.slice(0, 600) } };
}

/** Pulls the full holder name around the token, e.g. "Espressif Systems (Shanghai) Co., Ltd.". */
function guessHolder(text: string, token: string): string | undefined {
  const re = new RegExp(`(${token}[A-Za-z0-9 ,.&()'-]{0,60}?(?:Co\\.?,? ?Ltd\\.?|Ltd\\.?|Inc\\.?|AG|GmbH|Corporation|Corp\\.?|LLC|S\\.A\\.|B\\.V\\.))`, "i");
  return re.exec(text)?.[1]?.trim();
}

function failure(e: unknown, registryUrl: string, method: string): LookupResult {
  if (e instanceof BlockedError) return { outcome: "blocked", registryUrl, method, note: e.message };
  return { outcome: "error", registryUrl, method, note: (e as Error).message };
}

// ---------------------------------------------------------------- ISED --

interface FormShape {
  action: string;
  method: string;
  fields: [string, string][];
  certField?: string;
  submit?: [string, string];
  allNames: string[];
}

/** Finds the REL search form and the field that takes a certification number. */
export function parseSearchForm(html: string, baseUrl: string): FormShape | undefined {
  const forms = [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)];
  for (const [, attrs, body] of forms) {
    const action = /action\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1] ?? baseUrl;
    const method = (/method\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1] ?? "get").toLowerCase();
    const fields: [string, string][] = [];
    const allNames: string[] = [];
    let certField: string | undefined;
    let submit: [string, string] | undefined;
    for (const [tag] of body.matchAll(/<(input|button|select)\b[^>]*>/gi)) {
      const name = /name\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
      if (!name) continue;
      allNames.push(name);
      const type = (/type\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? "text").toLowerCase();
      const value = (/value\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? "").replace(/&amp;/g, "&");
      const id = /id\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? "";
      if (type === "hidden") fields.push([name, value]);
      else if ((type === "submit" || /^button/i.test(tag)) && /search|rechercher/i.test(name + value + id) && !submit) submit = [name, value || "Search"];
      else if (type === "text" && /cert/i.test(name + id) && !certField) certField = name;
    }
    if (certField) return { action: new URL(action.replace(/&amp;/g, "&"), baseUrl).toString(), method, fields, certField, submit, allNames };
  }
  return undefined;
}

class CookieJar {
  private jar = new Map<string, string>();
  take(res: Response) {
    const all = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    for (const c of all) {
      const [pair] = c.split(";");
      const eq = pair.indexOf("=");
      if (eq > 0) this.jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
  header(): Record<string, string> {
    return this.jar.size ? { Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {};
  }
}

async function follow(http: PoliteFetcher, jar: CookieJar, url: string, init: RequestInit = {}): Promise<{ url: string; res: Response }> {
  let current = url;
  let req: RequestInit = init;
  for (let hop = 0; hop < 6; hop++) {
    const res = await http.fetch(current, { ...req, redirect: "manual", headers: { ...(req.headers as Record<string, string>), ...jar.header() } });
    jar.take(res);
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      current = new URL(loc, current).toString();
      req = {}; // redirects after POST become GET
      continue;
    }
    return { url: current, res };
  }
  throw new Error("too many redirects");
}

export async function lookupIsed(http: PoliteFetcher, certNumber: string, holder?: string): Promise<LookupResult> {
  const method = "ISED REL search by certification number";
  const registryUrl = ISED_SEARCH_URL;
  const jar = new CookieJar();
  try {
    const start = await follow(http, jar, ISED_SEARCH_URL);
    const html = await start.res.text();
    const form = parseSearchForm(html, start.url);
    if (!form?.certField) {
      return { outcome: "inconclusive", registryUrl, method, note: "Could not find the certification-number field on the REL search form.", debug: { url: start.url, status: start.res.status, head: htmlToText(html).slice(0, 600) } };
    }
    const body = new URLSearchParams(form.fields);
    body.set(form.certField, certNumber);
    if (form.submit) body.set(form.submit[0], form.submit[1]);
    const result =
      form.method === "post"
        ? await follow(http, jar, form.action, { method: "POST", body: body.toString(), headers: { "Content-Type": "application/x-www-form-urlencoded" } })
        : await follow(http, jar, `${form.action}${form.action.includes("?") ? "&" : "?"}${body}`);
    const text = htmlToText(await result.res.text());
    const r = judge(text, certNumber, holder, registryUrl, method);
    return { ...r, debug: { ...(r.debug ?? {}), form: { action: form.action, method: form.method, certField: form.certField, submit: form.submit, names: form.allNames } } };
  } catch (e) {
    return failure(e, registryUrl, method);
  }
}
