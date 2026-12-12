// @vitest-environment node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkValues } from "../../../../scripts/env-schema.mjs";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const valid = {
  DATABASE_URL: "postgres://user:pass@localhost:5432/db",
  CHEF_OWNER_PARTY_ID: "party_0123456789abcdef",
  CHEF_WEB_URL: "http://localhost:3400",
};

describe("Chef API env schema", () => {
  it.each([
    { name: "valid values pass", values: valid, ok: true, names: null },
    {
      name: "an empty CHEF_OWNER_PARTY_ID fails",
      values: { ...valid, CHEF_OWNER_PARTY_ID: "" },
      ok: false,
      names: "CHEF_OWNER_PARTY_ID",
    },
    {
      name: "a malformed CHEF_WEB_URL fails",
      values: { ...valid, CHEF_WEB_URL: "not-a-url" },
      ok: false,
      names: "CHEF_WEB_URL",
    },
  ])("$name", ({ values, ok, names }) => {
    const result = checkValues(project, values);
    expect(result.ok).toBe(ok);
    expect(names === null || result.output.includes(names)).toBe(true);
  });
});
