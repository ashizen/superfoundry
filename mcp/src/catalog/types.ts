/**
 * Catalog types, kept structurally compatible with the /catalog read library
 * (catalog/src/types.ts). Fields the MCP server does not need are optional
 * here, so a record from createCatalog() is assignable to these types.
 * Until /catalog is wired in, a small fixture implements the same interface.
 */

export type ItemKind = "chip" | "module" | "board";
export type Region = "US" | "CA" | "EU";

/** FCC = US, ISED = Canada, CE = EU self-declaration (no central registry). */
export type CertScheme = "FCC" | "ISED" | "CE";

/**
 * verified: found in the FCC or ISED registry under the expected holder.
 * unverified: from vendor material, not checked yet.
 * mismatch: the registry lookup did not confirm the ID or holder.
 * declared: CE self-declaration; there is no registry, only the maker's DoC.
 *
 * Only "verified" may be shown as "certified".
 */
export type CertStatus = "verified" | "unverified" | "mismatch" | "declared";

export interface SourceRef {
  url: string;
  title?: string;
  retrievedAt?: string;
}

export interface Verification {
  checkedAt: string;
  registryUrl: string;
  method: string;
  registryHolder?: string;
  note?: string;
}

export interface Certification {
  scheme: CertScheme;
  id: string;
  holder?: string;
  granteeCode?: string;
  url?: string;
  status: CertStatus;
  /** Set only when status is "verified". */
  verifiedAt?: string;
  verification?: Verification;
  approvalType?: "full-modular" | "limited-modular" | "end-product" | "unknown";
  /** Modular approval limits (antenna, host, RF exposure). */
  conditions?: string[];
  claimSource?: SourceRef;
}

export interface LinkRef {
  title: string;
  url: string;
}

export interface FirmwareRef extends LinkRef {
  license?: string;
  kind?: string;
}

export interface Pairing {
  id: string;
  note: string;
  relation?: string;
  evidence?: string;
}

export interface Footprint {
  package: string;
  pinCount?: number;
  kicadSymbol?: string;
  kicadFootprint?: string;
}

export interface StockQuote {
  distributor: string;
  qty: number;
  unitPriceUsd: number;
  checkedAt: string;
}

export interface CatalogItem {
  /** "<manufacturer-slug>/<part-slug>", lowercase. */
  id: string;
  kind: ItemKind;
  mpn: string;
  manufacturer: string;
  name: string;
  category: string;
  description: string;
  lifecycle?: "active" | "nrnd" | "eol" | "unknown";
  tags?: string[];
  chip?: string;
  interfaces: string[];
  specs?: { radios?: string[]; [key: string]: unknown };
  antenna?: { type: string; notes?: string };
  certifications: Certification[];
  footprint?: Footprint;
  datasheetUrl?: string;
  productUrl?: string;
  referenceDesigns: LinkRef[];
  firmware: FirmwareRef[];
  pairings: Pairing[];
  stock?: StockQuote[];
  sources?: SourceRef[];
  updatedAt?: string;
  reviewedBy?: string;
}

export interface CatalogItemSummary {
  id: string;
  kind: ItemKind;
  mpn: string;
  manufacturer: string;
  name: string;
  category: string;
  description: string;
  interfaces: string[];
  /** Regions where the item counts as certified (US/CA: registry-verified; EU: CE declared). */
  certifiedRegions: Region[];
  certifications: Pick<Certification, "scheme" | "id" | "status">[];
}

export interface CatalogQuery {
  text?: string;
  kind?: ItemKind;
  category?: string;
  manufacturer?: string;
  /** Item must expose all of these interfaces. */
  interfaces?: string[];
  /** Item must have a radio starting with this, e.g. "wifi" or "ble". */
  radio?: string;
  region?: Region;
  /** true: only certified items (for region if given). false: only items with none. */
  certified?: boolean;
  limit?: number;
  cursor?: string;
}

export interface CatalogPage {
  items: CatalogItemSummary[];
  nextCursor?: string;
  total: number;
}
