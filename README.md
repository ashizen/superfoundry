# Foundry Gateway

Where a person's AI agent comes to get a gadget made: certified parts, the compliance path, and who builds what where, by when, for how much. Category: agentic bridge manufacturing, from one prototype to a first run of up to about 1,000 units. (Super Foundry is the long-term end-to-end vision; this repository is the gateway.)

- `catalog/`: Foundry Catalog, an agent-readable database of chips and pre-certified modules.
- `mcp/`: Foundry Gateway MCP server (remote HTTP and stdio): catalog search, compliance path check, tiered build quotes by reception date, shopping lists, assembly manuals, OpenAPI, llms.txt and discovery manifests. See [mcp/README.md](mcp/README.md).

What the gateway does and does not do is locked in [SCOPE.md](SCOPE.md).
