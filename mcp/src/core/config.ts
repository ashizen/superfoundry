export interface GatewayConfig {
  /** Public origin, e.g. https://gateway.example.com (no trailing slash). */
  publicUrl: string;
  version: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const port = env.PORT ?? "8787";
  return {
    publicUrl: (env.FOUNDRY_PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/+$/, ""),
    version: "0.1.0",
  };
}
