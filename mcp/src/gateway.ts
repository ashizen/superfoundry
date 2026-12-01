import { createFixtureCatalog, type CatalogSource } from "./catalog/index.js";
import { loadConfig, type GatewayConfig } from "./core/config.js";
import { GatewayService } from "./core/service.js";

/**
 * Wire up the gateway. Pass a catalog to use the real /catalog read library;
 * by default the small built-in fixture is used.
 */
export function createGateway(opts: { catalog?: CatalogSource; config?: GatewayConfig; now?: () => Date } = {}) {
  const config = opts.config ?? loadConfig();
  const catalog = opts.catalog ?? createFixtureCatalog();
  const service = new GatewayService({ catalog, config, now: opts.now });
  return { config, catalog, service };
}
