import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { judgeRuns } from "../deploy-ci-gate.mjs";

const done = (conclusion) => ({ status: "completed", conclusion });

describe("judgeRuns", () => {
  it("passes when a run succeeded", () => {
    assert.equal(judgeRuns([done("success")]).ok, true);
  });

  it("passes when a rerun succeeded after a failure", () => {
    assert.equal(judgeRuns([done("failure"), done("success")]).ok, true);
  });

  for (const [name, runs, note] of [
    ["a run still going", [{ status: "in_progress", conclusion: "" }], "still running"],
    ["only failed runs", [done("failure")], "failed (failure)"],
    ["no run at all", [], "no run found for this commit"],
  ]) {
    it(`refuses on ${name}`, () => {
      assert.deepEqual(judgeRuns(runs), { ok: false, note });
    });
  }
});
