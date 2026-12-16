import { defineRule } from "@oxlint/plugins";

import { isEffectMember } from "../shared/effect-member.ts";

const CATCH_ALL = new Set(["catchAll", "catch"]);

/** Handle errors by tag; `catchAll` swallows a tag added later (CODING_STANDARDS Effect 3.5). */
export const noEffectCatchAllRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow `Effect.catchAll` (Effect 4: `Effect.catch`); use `catchTag` or `catchTags`.",
    },
    messages: {
      catchAll:
        "Use `Effect.catchTag` or `Effect.catchTags`. `catchAll` (Effect 4: `catch`) sends every tag down one path, so an error added later is swallowed without a compile error.",
    },
  },
  createOnce(context) {
    return {
      MemberExpression(node) {
        if (isEffectMember(node, CATCH_ALL)) context.report({ node, messageId: "catchAll" });
      },
    };
  },
});
