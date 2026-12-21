import react from "@astrojs/react";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://eliselab.com",
  integrations: [react()],
  // The highlighter paints its own dark colours inline, which would ignore the five themes.
  // smartypants would turn the guide's straight quotes into curly ones.
  markdown: { syntaxHighlight: false, smartypants: false },
  server: { port: 3200 },
});
