import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Tests run on the fixed fixture by default so their expectations don't move
    // when catalog data changes. test/real-catalog.test.ts covers /catalog itself.
    env: { FOUNDRY_CATALOG: "fixture" },
  },
});
