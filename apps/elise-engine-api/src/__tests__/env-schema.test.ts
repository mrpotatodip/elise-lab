import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkValues, schemaItems } from "../../../../scripts/env-schema.mjs";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const bindingStrings = () => {
  const source = fs.readFileSync(path.join(project, "src/types/variables.ts"), "utf8");
  const block = source.slice(source.indexOf("export type Bindings = {"));
  const body = block.slice(0, block.indexOf("\n};"));
  return [...body.matchAll(/^\s+([A-Z][A-Z0-9_]*)(\?)?:\s*string;/gm)].map((m) => ({
    key: m[1]!,
    optional: m[2] === "?",
  }));
};

const wranglerVars = () => {
  const text = fs.readFileSync(path.join(project, "wrangler.jsonc"), "utf8");
  const block = /"vars":\s*\{([^}]*)\}/.exec(text)?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/"([A-Z][A-Z0-9_]*)":\s*"([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
};

const validValues = () => ({
  ...wranglerVars(),
  DATA_MASTER_KEY: randomBytes(32).toString("base64"),
  ANTHROPIC_API_KEY: `fake-${randomBytes(12).toString("hex")}`,
  SCAN_API_TOKEN: `fake-${randomBytes(12).toString("hex")}`,
  AUTH_SECRET: `fake-${randomBytes(12).toString("hex")}`,
  DATABASE_URL: `postgres://user:${randomBytes(12).toString("hex")}@localhost:5432/db`,
});

describe("engine env schema", () => {
  it("lists exactly the string keys of Bindings, optional ones included", () => {
    const schema = schemaItems(project)
      .map(({ key, optional }) => ({ key, optional }))
      .toSorted((a, b) => a.key.localeCompare(b.key));
    const bindings = bindingStrings().toSorted((a, b) => a.key.localeCompare(b.key));
    expect(schema).toEqual(bindings);
  });

  it("accepts valid values", () => {
    expect(checkValues(project, validValues()).ok).toBe(true);
  });

  it.each(["SCAN_API_TOKEN", "DATABASE_URL", "AUTH_SECRET"])("fails and names %s when it is empty", (key) => {
    const result = checkValues(project, { ...validValues(), [key]: "" });
    expect(result.ok).toBe(false);
    expect(result.output).toContain(key);
  });

  it.each(["short", randomBytes(16).toString("base64")])("rejects the malformed Data master key %s", (bad) => {
    const result = checkValues(project, { ...validValues(), DATA_MASTER_KEY: bad });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("DATA_MASTER_KEY");
  });
});
