import { writeFileSync } from "node:fs";
import { buildOpenApi } from "../src/http/openapi.js";
import { loadConfig } from "../src/core/config.js";

const config = loadConfig({ ...process.env, FOUNDRY_PUBLIC_URL: process.env.FOUNDRY_PUBLIC_URL ?? "https://gateway.superfoundry.example" });
writeFileSync(new URL("../openapi.json", import.meta.url), JSON.stringify(buildOpenApi(config), null, 2) + "\n");
console.log("wrote openapi.json");
