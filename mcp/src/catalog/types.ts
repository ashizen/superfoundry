/**
 * Catalog types. These mirror the read library exported by /catalog
 * (catalog/src/index.ts). Until that lands, the MCP server uses a small
 * fixture that implements the same CatalogSource interface.
 */

export type ItemKind = "chip" | "module" | "board";
export type Region = "US" | "CA" | "EU";

export type CertScheme = "FCC" | "ISED" | "CE" | "UKCA" | "MIC" | "OTHER";

/**
 * verified: the ID was checked against the FCC or ISED registry (verifiedAt is set).
 * unverified: the vendor claims it, nobody has checked the registry yet.
 * mismatch: the registry disagrees with the vendor claim.
 */
export type CertStatus = "verified" | "unverified" | "mismatch";

export interface Certification {
  scheme: CertScheme;
  id: string;
  status: CertStatus;
  holder?: string;
  /** Modular approval limits, e.g. "PCB trace antenna only, 20 cm separation". */
  conditions?: string;
  url?: string;
  source?: string;
  /** ISO date. Set only after a registry check. */
  verifiedAt?: string;
}

export interface Link {
  title: string;
  url: string;
}

export interface FirmwareLink extends Link {
  license?: string;
}

export interface Footprint {
  package: string;
  pinCount?: number;
  kicadSymbol?: string;
  kicadFootprint?: string;
}

export interface Pairing {
  id: string;
  note: string;
}

export interface StockEntry {
  distributor: string;
  qty: number;
  unitPriceUsd: number;
  checkedAt: string;
}

export interface CatalogItemSummary {
  id: string;
  kind: ItemKind;
  mpn: string;
  manufacturer: string;
  name: string;
  category: string;
  description: string;
  certifications: Certification[];
}

export interface CatalogItem extends CatalogItemSummary {
  interfaces: string[];
  footprint?: Footprint;
  datasheetUrl?: string;
  referenceDesigns: Link[];
  firmware: FirmwareLink[];
  pairings: Pairing[];
  stock?: StockEntry[];
}

export interface CatalogQuery {
  text?: string;
  kind?: ItemKind;
  category?: string;
  /** Only items with a registry-verified certification valid in this region. */
  region?: Region;
  /** true = only items with at least one registry-verified certification. */
  certified?: boolean;
  limit?: number;
  cursor?: string;
}

export interface CatalogPage {
  items: CatalogItemSummary[];
  nextCursor?: string;
}
