import { defineConfig, mergeConfig, type Plugin } from "vite";
import base from "../../vite.config";

const ENGINE_URL = "${env.ELISE_ENGINE_URL}";

const standInEngine = (url: string): Plugin => ({
  name: "stand-in-engine",
  enforce: "pre",
  transform(code, id) {
    if (!id.includes("/src/lib/engine-effect.ts")) return null;
    if (!code.includes(ENGINE_URL)) this.error(`engine-effect.ts no longer reads ${ENGINE_URL}: update this config.`);
    return code.replace(ENGINE_URL, url);
  },
});

export default defineConfig(async (env) => {
  const url = process.env.SCREEN_CHECK_ENGINE_URL;
  if (!url) throw new Error("Start this config with `pnpm screen:check`.");
  return mergeConfig(await base(env), {
    cacheDir: "node_modules/.vite-screen-check",
    // Vite's first scan misses this one, and finding it later reloads the first page halfway.
    optimizeDeps: { include: ["@tanstack/router-core > seroval"] },
    plugins: [standInEngine(url)],
  });
});
