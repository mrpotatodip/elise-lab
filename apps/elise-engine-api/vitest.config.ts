import { defineConfig } from "vitest/config";
import { resolve } from "path";

export default defineConfig({
  define: { MIGRATIONS_DIR: JSON.stringify(resolve(__dirname, "../../packages/db-elise/migrations")) },
  resolve: {
    alias: {
      "#/": resolve(__dirname, "src") + "/",
      "cloudflare:workers": resolve(__dirname, "src/__tests__/stubs/cloudflare-workers.ts"),
      "@cloudflare/sandbox": resolve(__dirname, "src/__tests__/stubs/cloudflare-sandbox.ts"),
    },
  },
  test: {
    globals: true,
    isolate: false,
    // Each worker holds its own database. Four finished no slower than nine on a 10-core
    // machine, on about a third less CPU. VITEST_MAX_WORKERS still overrides it.
    maxWorkers: 4,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
