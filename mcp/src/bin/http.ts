#!/usr/bin/env node
import { createGateway } from "../gateway.js";
import { createApp } from "../http/app.js";

const { service, config } = createGateway();
const port = Number(process.env.PORT ?? 8787);
createApp(service, config).listen(port, () => {
  console.log(`Foundry Gateway on :${port}  MCP: ${config.publicUrl}/mcp`);
});
