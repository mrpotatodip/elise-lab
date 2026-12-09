import { resolve } from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  define: { MIGRATIONS_DIR: JSON.stringify(resolve(import.meta.dirname, "../../packages/db-elise/migrations")) },
  resolve: { alias: { "#/": resolve(import.meta.dirname, "src") + "/" } },
  test: { globals: true, testTimeout: 30_000, hookTimeout: 60_000 },
});
