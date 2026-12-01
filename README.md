# Super Foundry

Agent-ready tools for agentic bridge manufacturing: taking a hardware idea from one prototype to a first run of up to about 1,000 units.

- `catalog/`: Foundry Catalog, an agent-readable database of chips and pre-certified modules.
- `mcp/`: Foundry Gateway MCP server (remote HTTP and stdio) with catalog search, circuit-board cost estimates, OpenAPI, llms.txt and discovery manifests. See [mcp/README.md](mcp/README.md).
