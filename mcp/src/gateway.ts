import { createCatalog } from "@superfoundry/catalog";
import { createFixtureCatalog, type CatalogSource } from "./catalog/index.js";
import { loadConfig, type GatewayConfig } from "./core/config.js";
import { GatewayService } from "./core/service.js";

/**
 * The catalog the server reads by default: the Foundry Catalog in /catalog.
 * Set FOUNDRY_CATALOG=fixture to use the small built-in fixture instead
 * (handy for demos and tests that need fixed data).
 */
export function defaultCatalog(env: NodeJS.ProcessEnv = process.env): CatalogSource {
  return env.FOUNDRY_CATALOG === "fixture" ? createFixtureCatalog() : createCatalog();
}

/** Wire up the gateway. Pass a catalog to override the default source. */
export function createGateway(opts: { catalog?: CatalogSource; config?: GatewayConfig; now?: () => Date } = {}) {
  const config = opts.config ?? loadConfig();
  const catalog = opts.catalog ?? defaultCatalog();
  const service = new GatewayService({ catalog, config, now: opts.now });
  return { config, catalog, service };
}
