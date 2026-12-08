import { defineRule } from "@oxlint/plugins";

/** Effect belongs to server code: the app's config turns this rule on everywhere, then off for its server files. */
export const noEffectImportRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow importing `effect` outside the files an app lists as server code.",
    },
    messages: {
      effectImport:
        "Effect runs in server code only. Keep this effect in a module's `server/` folder and call it from a server function through `runEngine`. A type-only import is fine.",
    },
  },
  createOnce(context) {
    return {
      ImportDeclaration(node) {
        if (node.importKind === "type") return;
        const source = node.source.value;
        if (source !== "effect" && !source.startsWith("effect/")) return;
        context.report({ node, messageId: "effectImport" });
      },
    };
  },
});
