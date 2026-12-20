import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findStandardsProblems } from "../check-standards.mjs";

const run = (rule) =>
  findStandardsProblems(["docs/standards/react.md", "apps/web/src/lib/engine-client.ts"], (file) =>
    file === "docs/standards/react.md" ? rule : "export const engineJson = () => engineAuth();",
  );

describe("findStandardsProblems", () => {
  it("accepts a rule whose file names and calls exist", () => {
    assert.deepEqual(run("Use `src/lib/engine-client.ts` and call `engineAuth()`."), []);
  });

  for (const [what, rule] of [
    ["a path", "See `src/lib/optimistic-cache.ts`."],
    ["a bare file name", "The runners (`chat-bot-mcp-tool.ts`) are exceptions."],
    ["a call", "Call `requireUser()` first."],
  ])
    it(`flags ${what} the repo does not have`, () => {
      assert.equal(run(rule).length, 1);
    });

  it("ignores names inside a fenced code block", () => {
    assert.deepEqual(run("```ts\n// `missing-file.ts`\n```"), []);
  });
});
