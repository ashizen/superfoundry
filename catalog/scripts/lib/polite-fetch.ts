/**
 * A deliberately slow, rule-following HTTP client for public registries and
 * vendor pages. It:
 *  - identifies itself with a descriptive User-Agent,
 *  - reads robots.txt once per host and refuses disallowed paths,
 *  - waits between requests to the same host (default 4 s),
 *  - stops talking to a host after a 401/403/429 (a block is a "no", not a puzzle),
 *  - never sends credentials, never retries around a block.
 */

export const USER_AGENT =
  "FoundryCatalogVerifier/0.1 (+https://github.com/ashizen/superfoundry/tree/main/catalog; registry fact-checking, low rate)";

export interface PoliteOptions {
  minIntervalMs?: number;
  timeoutMs?: number;
}

export class BlockedError extends Error {
  constructor(
    public readonly host: string,
    reason: string,
  ) {
    super(`${host}: ${reason}`);
  }
}

interface RobotsRules {
  allow: string[];
  disallow: string[];
  crawlDelayMs?: number;
}

/** Minimal robots.txt parser: uses the "*" group (and our own UA group if present). */
export function parseRobots(text: string, agent = "FoundryCatalogVerifier"): RobotsRules {
  const groups: { agents: string[]; rules: RobotsRules }[] = [];
  let current: { agents: string[]; rules: RobotsRules } | undefined;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: { allow: [], disallow: [] } };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "disallow" && value) current.rules.disallow.push(value);
    if (key === "allow" && value) current.rules.allow.push(value);
    if (key === "crawl-delay" && Number(value) > 0) current.rules.crawlDelayMs = Number(value) * 1000;
  }
  const mine = groups.find((g) => g.agents.some((a) => a !== "*" && agent.toLowerCase().includes(a)));
  const star = groups.find((g) => g.agents.includes("*"));
  return (mine ?? star)?.rules ?? { allow: [], disallow: [] };
}

const toRegex = (rule: string) =>
  new RegExp("^" + rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));

/** Longest-match wins, Allow beats Disallow on ties (RFC 9309). */
export function isAllowed(rules: RobotsRules, pathAndQuery: string): boolean {
  let best = { len: -1, allow: true };
  for (const r of rules.disallow) if (toRegex(r).test(pathAndQuery) && r.length > best.len) best = { len: r.length, allow: false };
  for (const r of rules.allow) if (toRegex(r).test(pathAndQuery) && r.length >= best.len) best = { len: r.length, allow: true };
  return best.allow;
}

export class PoliteFetcher {
  private robots = new Map<string, RobotsRules>();
  private lastHit = new Map<string, number>();
  private blocked = new Map<string, string>();
  private readonly minIntervalMs: number;
  private readonly timeoutMs: number;
  /** Every request made, for the run report. */
  readonly log: { url: string; status: number | string; at: string }[] = [];

  constructor(opts: PoliteOptions = {}) {
    this.minIntervalMs = opts.minIntervalMs ?? 4000;
    this.timeoutMs = opts.timeoutMs ?? 30000;
  }

  private async wait(host: string, extraDelayMs = 0) {
    const gap = Math.max(this.minIntervalMs, extraDelayMs);
    const since = Date.now() - (this.lastHit.get(host) ?? 0);
    if (since < gap) await new Promise((r) => setTimeout(r, gap - since));
    this.lastHit.set(host, Date.now());
  }

  private async raw(url: string, init: RequestInit = {}): Promise<Response> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      return await fetch(url, {
        redirect: "follow",
        ...init,
        signal: ctrl.signal,
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/json;q=0.9,*/*;q=0.5", ...(init.headers ?? {}) },
      });
    } finally {
      clearTimeout(t);
    }
  }

  private async rulesFor(origin: string): Promise<RobotsRules> {
    const cached = this.robots.get(origin);
    if (cached) return cached;
    let rules: RobotsRules = { allow: [], disallow: [] };
    try {
      await this.wait(new URL(origin).host);
      const res = await this.raw(origin + "/robots.txt");
      this.log.push({ url: origin + "/robots.txt", status: res.status, at: new Date().toISOString() });
      if (res.ok) rules = parseRobots(await res.text());
      // 4xx robots.txt = no rules; 5xx = treat the whole site as disallowed for now (RFC 9309).
      else if (res.status >= 500) rules = { allow: [], disallow: ["/"] };
    } catch {
      rules = { allow: [], disallow: ["/"] };
    }
    this.robots.set(origin, rules);
    return rules;
  }

  /** Fetches a public URL if robots.txt allows it. Throws BlockedError when the site says no. */
  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const u = new URL(url);
    const host = u.host;
    const why = this.blocked.get(host);
    if (why) throw new BlockedError(host, why);
    const rules = await this.rulesFor(u.origin);
    if (!isAllowed(rules, u.pathname + u.search)) throw new BlockedError(host, `robots.txt disallows ${u.pathname}`);
    await this.wait(host, rules.crawlDelayMs);
    let res: Response;
    try {
      res = await this.raw(url, init);
    } catch (e) {
      this.log.push({ url, status: `error: ${(e as Error).message}`, at: new Date().toISOString() });
      throw e;
    }
    this.log.push({ url, status: res.status, at: new Date().toISOString() });
    if ([401, 403, 429].includes(res.status)) {
      this.blocked.set(host, `HTTP ${res.status}; not retrying this host in this run`);
      throw new BlockedError(host, `HTTP ${res.status}`);
    }
    return res;
  }
}

/** Strips tags and collapses whitespace, for matching facts in registry HTML. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}
