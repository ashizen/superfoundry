# Foundry Gateway MCP server

One MCP address any AI agent can add, with no account and no key. The customer's own agent designs the product; Foundry Gateway answers how it gets made. What is in and out of scope is locked in [`SCOPE.md`](../SCOPE.md).

Every money and date answer is an estimate range until partner shops are signed. Ordering and payments are designed as interfaces and stubs (see [Payments and approval](#payments-and-approval)).

## Tools

| MCP tool | REST | What it does |
| --- | --- | --- |
| `search_catalog` | `GET /v1/catalog/search` | Text search with filters: `kind`, `category`, `manufacturer`, `interfaces`, `radio`, `region` (US, CA, EU), `certified`, `limit`, `cursor` |
| `get_catalog_item` | `GET /v1/catalog/items/{id}` | Full record for one item, including grant conditions |
| `check_compliance` | `POST /v1/compliance/check` | Home-built, marketed product or blocked, with blockers, requirements, label text and module grant conditions |
| `quote_build` | `POST /v1/quotes/build` | Three fidelity tiers against the reception date: cost range, who builds what where, schedule windows, p50/p90 arrival, whether it makes the date, staged payment plan |
| `make_shopping_list` | `POST /v1/shopping-list` | Bill of materials for a tier, with prices, where to buy and certification status |
| `make_assembly_manual` | `POST /v1/manuals/assembly` | Build-it-yourself manual for prototype mode, ending with a compliance page |
| `estimate_board_cost` | `POST /v1/estimates/board` | Lower-level PCB, stencil and PCBA cost and delivery estimate |
| `place_order` | `POST /v1/orders` | Stub. Always refuses (HTTP 501); nothing is ordered or charged |
| `gateway_info` | `GET /v1/info` | What is live, what is coming, how payment and approval will work |

### Build requests

`check_compliance`, `quote_build`, `make_shopping_list` and `make_assembly_manual` take the same request (`src/build/schema.ts`):

```json
{
  "mode": "prototype",
  "description": "talking desk companion",
  "parts": [{ "id": "espressif/esp32-s3-wroom-1" }, { "id": "tdk/ics-43434" }, { "id": "analog/max98357a" }],
  "extras": [{ "name": "40 mm 4 ohm speaker", "kind": "speaker" }],
  "units": 1,
  "power": "usb",
  "shipTo": "US",
  "receptionDate": "2027-01-05"
}
```

`receptionDate` is only for `quote_build`; `tier` picks the variant for the shopping list and manual. The compliance rules (`src/build/compliance.ts`) encode the project's reading of 47 CFR 2.803 and 15.23: prototype means self-built, 5 units or fewer, parts bought by the person (no kit), no mains wiring; anything assembled by a partner and shipped for money is commercial. The tier model (`src/build/quote.ts`) reuses the board estimator for the custom board, and in prototype mode the partner builds the board without the radio module, which the person fits.

## Discovery

The HTTP server also serves:

- `/mcp`: MCP over Streamable HTTP (stateless, POST only)
- `/openapi.json`: OpenAPI 3.0 spec for the REST endpoints (also committed as [`openapi.json`](openapi.json))
- `/llms.txt`: a short guide for language models
- `/.well-known/foundry.json`: capabilities, payment methods and owner-approval model
- `/.well-known/mcp.json`: MCP server card
- [`server.json`](server.json): entry for the official MCP Registry (publish once the public URL is live)

## Run it

```bash
cd mcp
npm install   # also installs and builds ../catalog
npm test
npm run build

# Remote (Streamable HTTP) on :8787
FOUNDRY_PUBLIC_URL=https://gateway.example.com npm start

# Local (stdio), for Claude Desktop, Claude Code and similar clients
node dist/bin/stdio.js
```

Claude Code: `claude mcp add --transport http foundry https://gateway.example.com/mcp`, or for stdio `claude mcp add foundry -- node /path/to/mcp/dist/bin/stdio.js`.

Environment variables: `PORT` (default 8787), `FOUNDRY_PUBLIC_URL` (used in links, the OpenAPI `servers` entry and the manifests), and `FOUNDRY_CATALOG=fixture` to serve the small built-in fixture instead of the real catalog. Regenerate the committed spec with `npm run openapi`.

## Layout

```
src/
  catalog/     CatalogSource interface, types, in-memory source, fixture data
  build/       Build requests: compliance path, tiered quotes, shopping list, assembly manual
  estimate/    Board cost and lead-time model (heuristic, versioned)
  payments/    Payment rail and owner-approval interfaces, cap checks, stubs
  core/        Transport-neutral service shared by MCP and REST
  mcp/         MCP tool registration
  http/        Express app, OpenAPI, llms.txt and manifests
  bin/         stdio and HTTP entry points
```

## Catalog source

The server reads the Foundry Catalog in `/catalog` (the `@superfoundry/catalog` package, linked with `file:../catalog`) through the `CatalogSource` interface (`search`, `get`). `npm install` in `mcp/` also installs and builds the catalog. Set `FOUNDRY_CATALOG=fixture` to use the 10-item fixture in `src/catalog/fixture-data.ts` instead. The fixture includes an I2S microphone (`tdk/ics-43434`) and a speaker amplifier (`analog/max98357a`) for the worked build example; the real catalog doesn't have those two yet, so a build that names them only fully resolves on the fixture. Tests run on the fixture by default so their expectations stay fixed; `test/real-catalog.test.ts` covers the real catalog. To pass a different source:

```ts
const { service } = createGateway({ catalog: myCatalogSource });
```

Ids look like `espressif/esp32-s3-wroom-1`; the REST route takes the slash as part of the path. Certification rules follow the catalog: US and CA count as certified only when the FCC or ISED ID is `verified` against the registry, EU counts when a CE declaration is on file (`declared`). Passing `region` alone means "certified for that region". Each certification comes back with a plain-language `note` so agents don't call an unverified part certified.

## The estimate model

`src/estimate/board.ts` is a heuristic hand-tuned to the published price patterns of budget online PCB shops in late 2026. It is not a quote from any shop. It prices a setup fee plus a per-area rate by layer count (with volume breaks), finish, thickness and colour extras, an optional stencil, assembly setup, per-part loading, per-joint placement, optional component cost with attrition, and shipping by region and weight.

Confidence is never `high`, since no shop has priced the exact job. It drops to `low` for 6+ layers, runs over 1,000, boards over 300 mm, unknown component cost, poorly modelled regions, or an order window that overlaps the Lunar New Year factory shutdown. Taxes, duties and tariffs are excluded and listed as such. The model version is returned with every estimate so results can be compared once firm quotes start flowing.

## Payments and approval

`src/payments/` holds the design for paid calls and orders. Nothing in it moves money.

1. A paid call (firm quote, design check, order) answers with `PaymentRequired`, listing the accepted rails: x402, Stripe machine payments, ACP and AP2.
2. The agent pays with a rail it already has and retries with a `PaymentProof`. Each rail is a `PaymentRailAdapter` with `offer()` and `verify()`.
3. The first verified payment registers the agent as an `AgentIdentity`. No sign-up form.
4. Orders also need an `OwnerMandate`: the person approves once through a link (`OwnerApprovalService.requestMandate`), setting a per-order cap, a monthly cap, allowed processes and a ship-to address. After that the agent orders on its own within the caps, and orders above an optional line still ask the person.

`checkCaps()` is real, tested logic. The rails (`DisabledRail`) and approval service (`NotLiveApprovalService`) are stubs that refuse every call until ordering goes live.
