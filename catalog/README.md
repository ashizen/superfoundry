# Foundry Catalog

An agent-readable database of chips, pre-certified radio modules and certified boards. It answers one question in one call: *which certified part does this job in my country, has open firmware, and pairs with what I already chose?*

Every certification claim carries its status. Only a claim that was checked against the government registry is ever reported as certified.

## Layout

```
catalog/
  data/items/*.json          one record per part (file name = id with "/" -> ".")
  schema/catalog-item.schema.json   JSON Schema (draft 2020-12) for a record
  src/                        TypeScript read library (no runtime dependencies)
  scripts/validate.ts         schema + cross-reference checks
  scripts/attest.ts           record a person's manual FCC / ISED registry check
  scripts/verify-certs.ts     automated FCC / ISED lookups (only where the registry permits)
  scripts/verify-links.ts     URL checks + GitHub firmware license check
  scripts/ingest-fcc.ts       list a maker's FCC grants as review candidates
  test/                       node:test suites
```

## Using the library

```ts
import { createCatalog, search, get } from "@superfoundry/catalog"; // or "../catalog/src/index.js"

const { items, nextCursor, total } = await search({
  text: "wifi camera",
  kind: "module",            // "chip" | "module" | "board"
  radio: "wifi",
  interfaces: ["I2C"],
  region: "CA",              // "US" (FCC) | "CA" (ISED) | "EU" (CE)
  certified: true,           // registry-verified only
  limit: 20,
});

const module = await get("espressif/esp32-s3-wroom-1"); // also accepts an exact MPN
```

`createCatalog()` returns a `Catalog` that implements `CatalogSource { search, get }`, plus `getSync`, `searchSync`, `all()` and `pairingsOf(id)`. Pass `{ dataDir }` or `{ items }` to load other data. `FOUNDRY_CATALOG_DATA_DIR` overrides the bundled data directory. `schemaPath()` and `catalogItemSchema()` expose the JSON Schema.

## Certification status

| status | meaning | shown to agents as |
|---|---|---|
| `verified` | Found in the FCC EAS or ISED REL registry under the expected holder. Has `verifiedAt` and `verification`. | certified |
| `unverified` | Taken from vendor material; not yet checked. | "claimed by the vendor, not yet verified" |
| `mismatch` | The registry did not confirm the ID or the holder. Needs a person to look. | not certified |
| `declared` | CE self-declaration, with a link to the maker's Declaration of Conformity. The EU has no central registry. | CE declared |

`certified: true` with `region: "US"` or `"CA"` matches only `verified`. With `"EU"` it matches `declared`. Conditions on a grant (antenna type and gain, host labelling, end-product testing) are in `conditions` and must be passed on to whoever designs the host board.

## Data rules

Sources are used in this order, as set out in the catalog plan:

1. Government registries (FCC EAS, ISED REL), manufacturer certification pages and datasheets, open-source repos via the GitHub API, and builds submitted with consent.
2. Official distributor APIs, called live per query. **Stock and price are never stored in records** (the schema rejects it).
3. Polite crawling only where robots.txt and the site terms allow it.

Never: getting around logins, CAPTCHAs, IP blocks, rate limits or paywalls; rehosting datasheets or vendor copy (store facts and link the source); or publishing a certification as verified without a registry check.

`scripts/lib/polite-fetch.ts` enforces the crawling rules in code: a descriptive User-Agent, robots.txt checked per host, at least 4 seconds between requests to a host, and it stops on 401, 403 or 429 instead of retrying.

## Scripts

```sh
npm ci
npm run validate                 # schema + references + id rules
npm test
npm run attest -- checklist      # markdown list of claims still to look up by hand
npm run attest -- record --by <login> --item <id> --scheme FCC --holder "<as shown>"
npm run attest -- record --by <login> --from attestations.json
npm run verify:certs             # automated lookup attempt, report only
npm run verify:links             # -> reports/verify-links.json
npm run ingest:fcc -- 2AC7Z XPY  # FCC grants per grantee code -> reports/fcc-candidates-*.json
```

The `catalog` GitHub workflow runs validation and tests on every change. Link checks run weekly, on manual dispatch, and on a push whose commit message contains `[verify]`; the report is uploaded as the `catalog-verification` artifact and nothing is committed automatically. Links a site refuses to let a bot check are reported as "not checked", not as broken.

### How certifications get verified

The first automated run (30 Nov 2026) showed that neither registry allows automated checks: the FCC EAS site answers automated clients with HTTP 403, and ISED's robots.txt disallows the REL search path. Neither publishes a bulk file of grants (data.gov carries FCC grantee registrations only). The scripts stopped as designed and changed nothing.

So verification is done by a person: `npm run attest -- checklist` lists each unverified claim with the grantee and product codes to type into the official search page, and `npm run attest -- record` stores the result under that person's GitHub login, with the holder name exactly as the registry shows it. `verify-certs` stays available for a registry that later offers an API or bulk data, or permits automated lookups.

## Seed data status

The 31 seed records (Espressif, Nordic, u-blox, Raytac, Murata, Infineon, Raspberry Pi, and common power and sensor chips) were transcribed from vendor material and carry `reviewedBy: "seed-unreviewed"`. Their certifications start as `unverified` until the registry check confirms them. Pairings marked `evidence: "untested"` are plausible on paper only.

## Adding a part

1. Add `data/items/<maker>.<part>.json` with `"$schema": "../../schema/catalog-item.schema.json"`.
2. Add certifications as `unverified`, with `claimSource` pointing at the vendor page that states them.
3. Run `npm run validate && npm test`, look the IDs up in the registries, and record them with `npm run attest -- record`.
