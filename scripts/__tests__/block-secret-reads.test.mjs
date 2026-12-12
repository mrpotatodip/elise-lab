import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const hook = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../block-secret-reads.mjs");
const status = (command) =>
  spawnSync("node", [hook], { encoding: "utf8", input: JSON.stringify({ tool_input: { command } }) }).status;

describe("block-secret-reads", () => {
  for (const command of [
    "cat apps/x/.dev.vars",
    "cat apps/x/.env",
    "cat apps/x/.env.local",
    "head apps/x/.env.development",
    "cat apps/x/.env.production.local",
    "grep KEY apps/x/.dev.vars.staging",
  ]) {
    it(`refuses ${command}`, () => {
      assert.equal(status(command), 2);
    });
  }

  for (const command of ["cat apps/x/.env.schema", "grep -c KEY apps/x/.dev.vars", "ls apps/x/.env"]) {
    it(`allows ${command}`, () => {
      assert.equal(status(command), 0);
    });
  }
});
