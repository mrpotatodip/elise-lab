import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { publishLiveTag } from "../deploy-publish.mjs";

describe("publishLiveTag", () => {
  it("pushes the tag, then starts the mirror", () => {
    const calls = [];
    const result = publishLiveTag("live/marketing", (command, args) => {
      calls.push([command, ...args]);
      return 0;
    });
    assert.deepEqual(calls, [
      ["git", "push", "-f", "origin", "live/marketing"],
      ["gh", "workflow", "run", "mirror-to-source"],
    ]);
    assert.equal(result.ok, true);
  });

  it("does not start the mirror when the push fails", () => {
    const calls = [];
    const result = publishLiveTag("live/engine", (command) => {
      calls.push(command);
      return command === "git" ? 1 : 0;
    });
    assert.deepEqual(calls, ["git"]);
    assert.equal(result.ok, false);
  });

  it("reports a mirror failure without throwing", () => {
    const result = publishLiveTag("live/engine", (command) => (command === "gh" ? 1 : 0));
    assert.equal(result.ok, false);
  });
});
