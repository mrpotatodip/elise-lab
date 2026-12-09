import { defineConfig } from "oxlint";

export default defineConfig({
  ignorePatterns: ["src/routeTree.gen.ts", "worker-configuration.d.ts"],
  plugins: ["typescript", "unicorn", "oxc", "react", "jsx-a11y", "import"],
  categories: {
    correctness: "error",
    suspicious: "error",
  },
  rules: {
    "react/react-in-jsx-scope": "off",
    "typescript/consistent-type-definitions": ["error", "type"],
    "typescript/no-explicit-any": "error",
    "import/no-default-export": "error",
  },
  overrides: [
    {
      // -----
      // Cloudflare reads a Worker's handler from the default export.
      // -----
      files: ["src/server.ts"],
      rules: { "import/no-default-export": "off" },
    },
    {
      // -----
      // `interface Register` is how TanStack Router's types are extended.
      // -----
      files: ["src/router.tsx"],
      rules: { "typescript/consistent-type-definitions": "off" },
    },
  ],
});
