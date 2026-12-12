import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkValues } from "../../../../scripts/env-schema.mjs";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const validUrl = `postgres://user:${randomBytes(12).toString("hex")}@localhost:5432/db`;

describe("db-elise env schema", () => {
  it.each([
    { name: "valid values pass", values: { DATABASE_URL: validUrl }, ok: true, names: null },
    { name: "an empty DATABASE_URL fails", values: { DATABASE_URL: "" }, ok: false, names: "DATABASE_URL" },
    { name: "a malformed DATABASE_URL fails", values: { DATABASE_URL: "not-a-url" }, ok: false, names: "DATABASE_URL" },
  ])("$name", ({ values, ok, names }) => {
    const result = checkValues(project, values);
    expect(result.ok).toBe(ok);
    expect(names === null || result.output.includes(names)).toBe(true);
  });
});
