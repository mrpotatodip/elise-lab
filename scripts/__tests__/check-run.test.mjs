import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkEnv } from "../check-run.mjs";

describe("checkEnv", () => {
  it("drops the hook's git variables, so a test's git init cannot write to the real repo", () => {
    const env = checkEnv({ GIT_DIR: "/repo/.git", GIT_INDEX_FILE: "/repo/.git/index", PATH: "/bin" }, 2);
    assert.deepEqual([env.GIT_DIR, env.GIT_INDEX_FILE, env.PATH], [undefined, undefined, "/bin"]);
  });

  it("keeps a worker count the caller set", () => {
    assert.equal(checkEnv({ VITEST_MAX_WORKERS: "7" }, 5).VITEST_MAX_WORKERS, "7");
  });
});
