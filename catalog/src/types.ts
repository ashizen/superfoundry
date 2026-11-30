/**
 * Foundry Catalog record types.
 *
 * The JSON schema in ../schema/catalog-item.schema.json describes the same
 * shape; scripts/validate.ts checks every data file against it.
 */

export type ItemKind = "chip" | "module" | "board";

export type Region = "US" | "CA" | "EU";

/** FCC = US, ISED = Canada, CE = EU self-declaration (no central registry). */
export type CertScheme = "FCC" | "ISED" | "CE";

/**
 * - verified: the ID was found in the government registry, under the expected holder.
 * - unverified: the ID comes from vendor material and has not been checked yet.
 * - mismatch: the registry lookup ran and did not confirm the ID or holder.
 * - declared: CE self-declaration; there is no registry, only the maker's DoC.
 *
 * Only "verified" may ever be shown to an agent or a person as "certified".
 */
export type CertStatus = "verified" | "unverified" | "mismatch" | "declared";

export interface SourceRef {
  url: string;
  title?: string;
  /** ISO date the source was read. */
  retrievedAt?: string;
}

export interface Verification {
  /** ISO timestamp of the registry check. */
  checkedAt: string;
  /** Registry page or query used for the check. */
  registryUrl: string;
  method: string;
  /** Holder / grantee name exactly as the registry shows it. */
  registryHolder?: string;
  /** Short human-readable note on what the registry returned. */
  note?: string;
}

export interface Certification {
  scheme: CertScheme;
  /** FCC ID (e.g. "2AC7Z-ESPS3WROOM1") or ISED certification number (e.g. "21098-ESPS3WROOM1"). */
  id: string;
  /** Certificate holder / grantee as the vendor names it. */
  holder?: string;
  /** FCC grantee code or ISED company number (the part before the dash). */
  granteeCode?: string;
  /** Public registry or DoC link for this certification. */
  url?: string;
  status: CertStatus;
  /** Set only when status is "verified". */
  verifiedAt?: string;
  verification?: Verification;
  /** Modular approval type and its limits (antenna, host, RF exposure). */
  approvalType?: "full-modular" | "limited-modular" | "end-product" | "unknown";
  conditions?: string[];
  /** Where the claim itself came from (vendor page, datasheet section). */
  claimSource?: SourceRef;
}

export interface LinkRef {
  title: string;
  url: string;
}

export interface FirmwareRef extends LinkRef {
  /** SPDX license id, e.g. "Apache-2.0". */
  license?: string;
  kind?: "sdk" | "framework" | "driver" | "rtos" | "example" | "application";
}

export type PairingRelation =
  | "contains" // module contains this chip
  | "works-with" // known-good combination
  | "power" // suitable supply / charger for it
  | "sensor"
  | "peripheral";

export type PairingEvidence =
  | "vendor-reference" // vendor reference design or official dev kit uses the pair
  | "official-driver" // an official SDK ships a driver for the pair
  | "community-verified" // a submitted build reports it working
  | "untested"; // plausible on paper only

export interface Pairing {
  /** Catalog id of the other item. */
  id: string;
  note: string;
  relation?: PairingRelation;
  evidence?: PairingEvidence;
}

export interface Footprint {
  /** Package / land pattern description, e.g. "SMD module, 18 x 25.5 mm, 41 pads". */
  package: string;
  pinCount?: number;
  /** KiCad library ids when a stock KiCad symbol/footprint exists. */
  kicadSymbol?: string;
  kicadFootprint?: string;
}

export interface Antenna {
  type: "pcb-trace" | "chip" | "u.fl" | "ipex-mhf4" | "external-pad" | "none";
  notes?: string;
}

export interface StockQuote {
  distributor: string;
  qty: number;
  unitPriceUsd: number;
  checkedAt: string;
}

export interface Specs {
  core?: string;
  radios?: string[];
  flashMB?: number;
  psramMB?: number;
  ramKB?: number;
  supplyV?: { min: number; max: number };
  tempC?: { min: number; max: number };
  dimensionsMm?: { w: number; l: number; h?: number };
  /** Free-form extra facts (keep them facts, not copied prose). */
  [key: string]: unknown;
}

export interface CatalogItem {
  /** "<manufacturer-slug>/<part-slug>", lowercase. */
  id: string;
  kind: ItemKind;
  /** Manufacturer part number as printed by the maker. */
  mpn: string;
  manufacturer: string;
  name: string;
  category: string;
  description: string;
  lifecycle?: "active" | "nrnd" | "eol" | "unknown";
  tags?: string[];
  /** Catalog id of the main chip inside a module or board. */
  chip?: string;
  interfaces: string[];
  specs?: Specs;
  antenna?: Antenna;
  certifications: Certification[];
  footprint?: Footprint;
  datasheetUrl?: string;
  productUrl?: string;
  referenceDesigns: LinkRef[];
  firmware: FirmwareRef[];
  pairings: Pairing[];
  /** Live distributor data. Empty in stored records: it is fetched per query, never cached here. */
  stock?: StockQuote[];
  /** Where the record's facts came from. */
  sources: SourceRef[];
  /** ISO date the record was last edited by a person or the pipeline. */
  updatedAt: string;
  /** Who last reviewed the record ("pipeline", a GitHub login, ...). */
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
  /** Regions where at least one registry-verified certification covers the item. */
  certifiedRegions: Region[];
  /** Certification ids by scheme, with status, for quick display. */
  certifications: Pick<Certification, "scheme" | "id" | "status">[];
}

export interface SearchQuery {
  /** Free text: matched against mpn, name, manufacturer, category, tags, description. */
  text?: string;
  kind?: ItemKind;
  category?: string;
  manufacturer?: string;
  /** Item must expose all of these interfaces (e.g. ["I2C", "SPI"]). */
  interfaces?: string[];
  /** Item must have at least one of these radios (e.g. "wifi", "ble"). */
  radio?: string;
  region?: Region;
  /**
   * true: only items with a registry-verified certification (for `region` if given).
   * false: only items with none. Omitted: no filter.
   */
  certified?: boolean;
  limit?: number;
  cursor?: string;
}

export interface SearchResult {
  items: CatalogItemSummary[];
  nextCursor?: string;
  total: number;
}

export interface CatalogSource {
  search(q: SearchQuery): Promise<SearchResult>;
  get(id: string): Promise<CatalogItem | null>;
}
