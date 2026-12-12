// @vitest-environment node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkValues } from "../../../../scripts/env-schema.mjs";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const validUrl = "http://localhost:8787";

describe("dashboard env schema", () => {
  it.each([
    { name: "valid values pass", values: { ELISE_ENGINE_URL: validUrl }, ok: true, names: null },
    {
      name: "an empty ELISE_ENGINE_URL fails",
      values: { ELISE_ENGINE_URL: "" },
      ok: false,
      names: "ELISE_ENGINE_URL",
    },
    {
      name: "a malformed ELISE_ENGINE_URL fails",
      values: { ELISE_ENGINE_URL: "not-a-url" },
      ok: false,
      names: "ELISE_ENGINE_URL",
    },
  ])("$name", ({ values, ok, names }) => {
    const result = checkValues(project, values);
    expect(result.ok).toBe(ok);
    expect(names === null || result.output.includes(names)).toBe(true);
  });
});
