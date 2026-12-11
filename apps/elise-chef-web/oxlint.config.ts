import { defineConfig } from "oxlint";

const SHARED_IMPORT_RULES = [
  { group: ["@/*"], message: "Use the `#/` alias (React 1.4)." },
  {
    group: ["#/modules/*/*", "#/modules/*/*/*"],
    message:
      "Import another module through its root barrel, `#/modules/{module}`. Inside a module, import siblings with a relative path (React 1.3).",
  },
];
const FORBID_HONO_RPC = {
  name: "hono/client",
  message: "No Hono RPC client: call the backend through a server function (React 3.1).",
};

const EFFECT_FILES = {
  "src/lib/use-window-event.ts": "a window event listener",
};

export default defineConfig({
  ignorePatterns: ["src/routeTree.gen.ts", "worker-configuration.d.ts"],
  plugins: ["typescript", "unicorn", "oxc", "react", "jsx-a11y", "vitest", "import"],
  categories: {
    correctness: "error",
    suspicious: "error",
  },
  jsPlugins: [{ name: "anti-slop", specifier: "../elise-frontend-web/tools/oxlint/anti-slop/index.ts" }],
  overrides: [
    {
      files: Object.keys(EFFECT_FILES),
      rules: { "anti-slop/no-use-effect": "off" },
    },
    {
      files: ["src/server.ts"],
      rules: { "import/no-default-export": "off" },
    },
    {
      files: ["src/router.tsx"],
      rules: { "typescript/consistent-type-definitions": "off" },
    },
    {
      files: ["**/__tests__/**"],
      rules: {
        "no-restricted-imports": ["error", { paths: [FORBID_HONO_RPC], patterns: [SHARED_IMPORT_RULES[0]] }],
        "no-console": "error",
        "vitest/expect-expect": "error",
        "vitest/no-conditional-expect": "error",
        "vitest/no-disabled-tests": "error",
        "vitest/no-focused-tests": "error",
        "vitest/no-identical-title": "error",
        "vitest/no-restricted-matchers": [
          "error",
          {
            toMatchSnapshot: "No snapshot tests (General 2.2).",
            toMatchInlineSnapshot: "No snapshot tests (General 2.2).",
          },
        ],
      },
    },
  ],
  rules: {
    "react/react-in-jsx-scope": "off",
    "typescript/consistent-type-definitions": ["error", "type"],
    "typescript/no-explicit-any": "error",
    "import/no-default-export": "error",
    "no-restricted-imports": ["error", { paths: [FORBID_HONO_RPC], patterns: SHARED_IMPORT_RULES }],
    "anti-slop/no-chained-type-assertions": "error",
    "anti-slop/no-conditional-empty-object-spread": "error",
    "anti-slop/no-deprecated-query-client-calls": "error",
    "anti-slop/no-known-value-widening": "error",
    "anti-slop/no-module-mocking": "error",
    "anti-slop/no-object-parameters": "error",
    "anti-slop/no-reflect-apply": "error",
    "anti-slop/no-reflect-get": "error",
    "anti-slop/no-runtime-typeof": "error",
    "anti-slop/no-shape-in-symbol-names": "error",
    "anti-slop/no-template-literal-class-name": "error",
    "anti-slop/no-unknown-parameters": "error",
    "anti-slop/no-unknown-returns": "error",
    "anti-slop/no-unknown-type-aliases": "error",
    "anti-slop/no-unlisted-comments": "error",
    "anti-slop/no-unsafe-dictionary-type": "error",
    "anti-slop/no-use-effect": "error",
    "anti-slop/no-widen-then-assert": "error",
    "anti-slop/require-safety-comment-for-type-assertion": "error",
  },
});
