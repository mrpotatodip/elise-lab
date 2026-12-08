import type { Plugin } from "vite";

const EFFECT_MODULE = /[\\/]node_modules[\\/](?:\.pnpm[\\/]effect@[^\\/]+[\\/]node_modules[\\/])?effect[\\/]/;

export const noEffectInBrowser = (): Plugin => ({
  name: "no-effect-in-browser",
  apply: "build",
  applyToEnvironment: (environment) => environment.name === "client",
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type !== "chunk") continue;
      const found = Object.keys(file.modules).find((id) => EFFECT_MODULE.test(id));
      if (found)
        this.error(`Effect reached the browser file ${file.fileName} through ${found}. Keep it in server code.`);
    }
  },
});
