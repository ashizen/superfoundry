#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createGateway } from "../gateway.js";
import { createMcpServer } from "../mcp/server.js";

const { service, config } = createGateway();
const server = createMcpServer(service, config.version);
await server.connect(new StdioServerTransport());
