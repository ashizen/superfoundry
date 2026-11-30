import type { CatalogItem, CatalogSource, Certification } from "../catalog/index.js";
import { estimateBoard, type BoardEstimate } from "../estimate/board.js";
import { PLANNED_RAILS } from "../payments/stubs.js";
import type { GatewayConfig } from "./config.js";
import { CatalogGetInput, CatalogSearchInput } from "./schemas.js";

type CertLike = Pick<Certification, "scheme" | "id" | "status"> & Partial<Certification>;
export type PresentedCertification<C extends CertLike = Certification> = C & { note: string };

function presentCert<C extends CertLike>(c: C): PresentedCertification<C> {
  const note =
    c.status === "verified"
      ? `Verified against the ${c.scheme} registry${c.verifiedAt ? ` on ${c.verifiedAt}` : ""}.`
      : c.status === "mismatch"
        ? "The registry did not confirm the vendor's claim. Do not treat this item as certified."
        : c.status === "declared"
          ? "CE self-declaration by the maker (the EU has no central registry). Declaration of Conformity on file."
          : "Claimed by the vendor, not yet verified against the registry. Do not call it certified.";
  return { ...c, note };
}

function present<T extends { certifications: CertLike[] }>(item: T): T & { certifications: PresentedCertification<T["certifications"][number]>[] } {
  return { ...item, certifications: item.certifications.map(presentCert) };
}

export interface GatewayDeps {
  catalog: CatalogSource;
  config: GatewayConfig;
  /** Used for "today" in estimates; injectable for tests. */
  now?: () => Date;
}

/** Transport-neutral operations shared by the MCP tools and the REST API. */
export class GatewayService {
  constructor(private readonly deps: GatewayDeps) {}

  async searchCatalog(raw: unknown) {
    const q = CatalogSearchInput.parse(raw);
    // A region on its own means "certified for that region".
    if (q.region && q.certified === undefined) q.certified = true;
    const page = await this.deps.catalog.search(q);
    return { ...page, items: page.items.map(present) };
  }

  async getCatalogItem(raw: unknown): Promise<(CatalogItem & { certifications: PresentedCertification[] }) | null> {
    const { id } = CatalogGetInput.parse(raw);
    const item = await this.deps.catalog.get(id);
    return item ? present(item) : null;
  }

  estimateBoard(raw: unknown): BoardEstimate {
    return estimateBoard(raw, this.deps.now?.() ?? new Date());
  }

  info() {
    const base = this.deps.config.publicUrl;
    return {
      name: "Foundry Gateway",
      version: this.deps.config.version,
      description:
        "Agent-ready catalog of chips and pre-certified modules, plus cost and ship-time estimates for circuit boards (bare PCB, PCB assembly, stencils).",
      account: "None needed. All live tools are free and need no key.",
      live: [
        { capability: "catalog_search", price: "free" },
        { capability: "catalog_get", price: "free" },
        { capability: "board_estimate", price: "free", note: "Ranges with a confidence level. Not a quote." },
      ],
      comingSoon: [
        { capability: "firm_quote", note: "Binding price and date from a partner shop, paid per call." },
        { capability: "design_check", note: "Design file review before ordering, paid per call." },
        { capability: "order", note: "Orders within owner-approved spending caps, with tracking." },
      ],
      payments: {
        status: "planned",
        rails: PLANNED_RAILS,
        registration: "No sign-up. An agent's first verified payment registers it.",
      },
      ownerApproval: {
        status: "planned",
        model:
          "Before an agent's first order, its human owner approves once through a link, setting a per-order cap, a monthly cap and a ship-to address. The agent then orders on its own within those caps.",
      },
      links: {
        mcp: `${base}/mcp`,
        openapi: `${base}/openapi.json`,
        llmsTxt: `${base}/llms.txt`,
        manifest: `${base}/.well-known/foundry.json`,
      },
    };
  }
}
