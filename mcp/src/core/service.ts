import type { CatalogItem, CatalogSource, Certification } from "../catalog/index.js";
import { estimateBoard, type BoardEstimate } from "../estimate/board.js";
import { PLANNED_RAILS } from "../payments/stubs.js";
import type { GatewayConfig } from "./config.js";
import { CatalogGetInput, CatalogSearchInput } from "./schemas.js";
import { checkCompliance } from "../build/compliance.js";
import { makeAssemblyManual } from "../build/manual.js";
import { resolveParts, unknownIdsError } from "../build/parts.js";
import { quoteBuild } from "../build/quote.js";
import { BuildRequest, type BuildRequestParams, ManualInput, PlaceOrderInput, QuoteBuildInput, ShoppingListInput } from "../build/schema.js";
import { makeShoppingList } from "../build/shopping.js";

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

export const GATEWAY_DESCRIPTION =
  "Where a person's AI agent comes to get a gadget made: certified chips and modules, the compliance path, who builds what where, tiered quotes against the date the person wants it, shipping windows, shopping lists, build-it-yourself manuals and staged payment plans.";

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

  private async resolve(req: Pick<BuildRequestParams, "parts" | "extras">) {
    const resolved = await resolveParts(this.deps.catalog, req);
    if (resolved.unknownIds.length) throw unknownIdsError(resolved.unknownIds);
    return resolved;
  }

  async checkCompliance(raw: unknown) {
    const req = BuildRequest.parse(raw);
    return checkCompliance(req, await this.resolve(req));
  }

  async quoteBuild(raw: unknown) {
    const req = QuoteBuildInput.parse(raw);
    return quoteBuild(req, await this.resolve(req), this.deps.now?.() ?? new Date());
  }

  async makeShoppingList(raw: unknown) {
    const req = ShoppingListInput.parse(raw);
    return makeShoppingList(req, await this.resolve(req));
  }

  async makeAssemblyManual(raw: unknown) {
    const req = ManualInput.parse(raw);
    return makeAssemblyManual(req, await this.resolve(req));
  }

  /** Stub: ordering is not live. Always refuses, and says what it will do. */
  placeOrder(raw: unknown) {
    PlaceOrderInput.parse(raw);
    return {
      status: "not_live" as const,
      placed: false,
      message:
        "Ordering is not live yet: partner shops and payments are not connected. Nothing was ordered or charged. Use make_shopping_list to buy parts directly for now.",
      whenLive: [
        "The person approves once through a link, setting a per-order cap, a monthly cap and a ship-to address.",
        "Each call pays the next stage of the quote's payment plan (design deposit, generic parts, custom fabrication, assembly and shipping) with a rail the agent already has.",
        "Custom fabrication is the point of no return: it is not refundable once a partner starts production.",
      ],
    };
  }

  info() {
    const base = this.deps.config.publicUrl;
    return {
      name: "Foundry Gateway",
      version: this.deps.config.version,
      description: GATEWAY_DESCRIPTION,
      role: "Your agent designs the product. Foundry Gateway answers how it gets made: certified parts, the compliance path, who builds what where, tiered quotes against the person's reception date, shipping windows, the shopping list, the assembly manual and the staged payment plan.",
      notOffered: [
        "Product design: schematics, firmware, CAD",
        "AI or companion software for the device",
        "A consumer app or storefront",
        "Owning factories or couriers",
        "Legal advice or product certification",
      ],
      account: "None needed. All live tools are free and need no key.",
      live: [
        { capability: "catalog_search", tool: "search_catalog", price: "free" },
        { capability: "catalog_get", tool: "get_catalog_item", price: "free" },
        { capability: "compliance_check", tool: "check_compliance", price: "free", note: "Rules-based planning aid, not legal advice." },
        { capability: "build_quote", tool: "quote_build", price: "free", note: "Three fidelity tiers with ranges, dates, routing and payment plan. Estimates, not quotes." },
        { capability: "shopping_list", tool: "make_shopping_list", price: "free" },
        { capability: "assembly_manual", tool: "make_assembly_manual", price: "free", note: "Prototype mode only." },
        { capability: "board_estimate", tool: "estimate_board_cost", price: "free", note: "Ranges with a confidence level. Not a quote." },
      ],
      comingSoon: [
        { capability: "firm_quote", note: "Binding price and date from signed partner shops." },
        { capability: "order", tool: "place_order", note: "Pays each payment-plan stage and books partners, within owner-approved caps, with tracking. Stub today." },
        { capability: "test_lab_quote", note: "Lab testing quotes for commercial mode." },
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
