# Foundry Gateway MCP server

One MCP address any AI agent can add, with no account and no key. v1 does two things:

- **Catalog**: search and read chips, pre-certified radio modules and dev boards, with certification status, reference designs, open firmware and known-good pairings.
- **Board estimates**: cost and delivery for bare PCBs, stencils and PCB assembly (PCBA), as low/mid/high ranges with typical (p50) and slow-case (p90) dates and a confidence level. Every result is labelled as an estimate, not a quote.

Firm quotes, design checks and orders come later, once partner shops are signed. The payment hook and owner approval are designed here as interfaces and stubs (see [Payments and approval](#payments-and-approval)).

## Tools

| MCP tool | REST | What it does |
| --- | --- | --- |
| `search_catalog` | `GET /v1/catalog/search` | Text search with filters: `kind`, `category`, `region` (US, CA, EU), `certified`, `limit`, `cursor` |
| `get_catalog_item` | `GET /v1/catalog/items/{id}` | Full record for one item |
| `estimate_board_cost` | `POST /v1/estimates/board` | PCB, stencil and PCBA cost and delivery estimate |
| `gateway_info` | `GET /v1/info` | What is live, what is coming, how payment and approval will work |

`region` and `certified` only match certifications whose status is `verified`, meaning the ID was checked against the FCC or ISED registry. Vendor claims that nobody has checked yet come back as `unverified`, with a plain-language `note` telling the agent not to call the part certified.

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
npm install
npm test
npm run build

# Remote (Streamable HTTP) on :8787
FOUNDRY_PUBLIC_URL=https://gateway.example.com npm start

# Local (stdio), for Claude Desktop, Claude Code and similar clients
node dist/bin/stdio.js
```

Claude Code: `claude mcp add --transport http foundry https://gateway.example.com/mcp`, or for stdio `claude mcp add foundry -- node /path/to/mcp/dist/bin/stdio.js`.

Environment variables: `PORT` (default 8787) and `FOUNDRY_PUBLIC_URL` (used in links, the OpenAPI `servers` entry and the manifests). Regenerate the committed spec with `npm run openapi`.

## Layout

```
src/
  catalog/     CatalogSource interface, types, in-memory source, fixture data
  estimate/    Board cost and lead-time model (heuristic, versioned)
  payments/    Payment rail and owner-approval interfaces, cap checks, stubs
  core/        Transport-neutral service shared by MCP and REST
  mcp/         MCP tool registration
  http/        Express app, OpenAPI, llms.txt and manifests
  bin/         stdio and HTTP entry points
```

## Catalog source

The server reads the catalog through the `CatalogSource` interface (`search`, `get`). Until the `/catalog` read library lands it uses a small fixture of 8 items in `src/catalog/fixture-data.ts`. All fixture certification IDs are hand-copied vendor values marked `unverified`, so `certified: true` returns nothing until real, registry-checked data is plugged in. To switch:

```ts
import { createCatalog } from "../../catalog/src/index.js";
const { service } = createGateway({ catalog: createCatalog() });
```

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
