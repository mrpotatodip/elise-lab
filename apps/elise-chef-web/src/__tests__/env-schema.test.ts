// @vitest-environment node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { checkValues } from "../../../../scripts/env-schema.mjs";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

it("the Chef page schema accepts no values at all", () => {
  expect(checkValues(project, {}).ok).toBe(true);
});
