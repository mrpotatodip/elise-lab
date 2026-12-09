import { defineConfig } from "oxlint";

export default defineConfig({
  plugins: ["typescript", "unicorn", "oxc", "vitest", "promise"],
  categories: {
    correctness: "error",
    suspicious: "error",
  },
  jsPlugins: [{ name: "anti-slop-effect", specifier: "@repo/oxlint-effect" }],
  rules: {
    "anti-slop-effect/no-effect-catch-all": "error",
    "anti-slop-effect/no-effect-run-outside-runner": "error",
    "anti-slop-effect/no-throw-in-effect-gen": "error",
    "anti-slop-effect/require-return-yield-error": "error",
    "anti-slop-effect/require-tagged-error-name": "error",
    "anti-slop-effect/require-try-promise-catch": "error",
    "typescript/consistent-type-definitions": ["error", "type"],
    "typescript/no-explicit-any": "error",
    // -----
    // Effect's tagged errors discriminate on its own `_tag` field.
    // -----
    "no-underscore-dangle": ["error", { allow: ["_tag"] }],
  },
  overrides: [
    {
      files: ["src/run.ts"],
      rules: { "anti-slop-effect/no-effect-run-outside-runner": "off" },
    },
    {
      files: ["src/modules/**"],
      rules: {
        "anti-slop-effect/no-async-in-effect-layers": "error",
        "anti-slop-effect/no-run-effect-in-effect-layers": "error",
        "anti-slop-effect/require-effect-return-type": "error",
      },
    },
    {
      files: ["**/__tests__/**"],
      rules: {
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
});
