import { resolve } from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "#/": resolve(__dirname, "src") + "/",
      "cloudflare:workers": resolve(__dirname, "src/__tests__/stubs/cloudflare-workers.ts"),
    },
  },
  // Workers are reused between files, which halved the run. A stubbed global is put back after
  // each test so it cannot reach the next file.
  test: { globals: true, isolate: false, unstubGlobals: true },
});
