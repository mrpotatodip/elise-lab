import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { log, type LogFields } from "#/lib/log";

const SCAN = "mq3k9x2ab-11111111-2222-4333-8444-555555555555";
const SCAN_UUID = "11111111-2222-4333-8444-555555555555";
const ACCOUNT = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const OTHER = "99999999-8888-4777-8666-555555555555";

const BEARER = ["Bear", "er"].join("");
const BEARER_SECRET = ["abc123", "SECRET"].join("");
const CLI_TOKEN = ["elc", "abcdef123456"].join("_");
const ANTHROPIC_KEY = ["sk", "ant", "api03", "ZZZZZZZZZZ"].join("-");

const LEVELS = ["error", "warn", "info"] as const;
type Level = (typeof LEVELS)[number];

afterEach(() => vi.restoreAllMocks());

const entryOf = (message: string, fields: LogFields = {}, level: Level = "error") => {
  const out = vi.spyOn(console, level).mockImplementation(() => undefined);
  log[level](message, fields);
  const [[line]] = out.mock.calls;
  return z.record(z.string(), z.json()).parse(JSON.parse(String(line)));
};

const textOf = (message: string, fields: LogFields = {}) => JSON.stringify(entryOf(message, fields));

describe("log keeps only the two allowed ids", () => {
  it("keeps scanId and accountId when they are top-level fields holding an id", () => {
    expect(entryOf("scan failed", { scanId: SCAN, accountId: ACCOUNT })).toEqual({
      level: "error",
      message: "scan failed",
      scanId: SCAN,
      accountId: ACCOUNT,
    });
  });

  it("keeps a scanId that is a bare UUID", () => {
    expect(entryOf("scan failed", { scanId: SCAN_UUID })).toMatchObject({ scanId: SCAN_UUID });
  });

  it.each([
    { name: "a UUID in a field of another name", fields: { runnerId: OTHER } },
    { name: "a UUID nested in an object field", fields: { change: { runner: OTHER } } },
    { name: "a UUID in a list field", fields: { runners: [OTHER] } },
    { name: "a scanId nested below the top level", fields: { x: { scanId: SCAN_UUID } } },
    { name: "an accountId nested below the top level", fields: { x: { accountId: ACCOUNT } } },
  ])("hides $name", ({ fields }) => {
    const text = textOf("scan failed", fields);
    expect([OTHER, SCAN_UUID, ACCOUNT].filter((id) => text.includes(id))).toEqual([]);
    expect(text).toContain("<id>");
  });

  it("hides a UUID in the message, even the allowed one", () => {
    expect(entryOf(`scan ${SCAN_UUID} and ${OTHER}`, { scanId: SCAN })).toMatchObject({
      message: "scan <id> and <id>",
      scanId: SCAN,
    });
  });

  it.each([
    { name: "an email", value: "ana@example.com", secret: "ana@example.com" },
    { name: "a URL", value: "see https://github.com/acme/vault now", secret: "acme/vault" },
    { name: "text that holds an id", value: `${SCAN_UUID} extra`, secret: SCAN_UUID },
    { name: "an id with text before it", value: `x ${SCAN_UUID}`, secret: SCAN_UUID },
  ])("redacts a scanId that holds $name instead of an id", ({ value, secret }) => {
    expect(textOf("scan failed", { scanId: value })).not.toContain(secret);
  });

  it("redacts a scanId that is not a string", () => {
    expect(entryOf("scan failed", { scanId: { a: OTHER } })).toEqual({
      level: "error",
      message: "scan failed",
      scanId: { a: "<id>" },
    });
  });
});

describe("log hides the values of a failed query", () => {
  const failed = `Failed query: select 1 where token = $1\nparams: reset-password:${BEARER_SECRET},second`;

  it.each([
    { name: "an error and its cause", fields: { error: new Error(failed, { cause: new Error("connection lost") }) } },
    { name: "a defect with its stack", fields: { cause: `Error: ${failed}\n    at run (worker.js:1:1)` } },
  ])("in $name, and keeps what follows", ({ fields }) => {
    const text = textOf("query failed", fields);
    expect(text).not.toContain(BEARER_SECRET);
    expect(text).toContain("params <redacted>");
    expect(text).toMatch(/connection lost|at run/);
  });
});

describe("log field names", () => {
  it.each([
    { name: "profile", value: "lite" },
    { name: "phase", value: "recon" },
    { name: "status", value: "failed" },
    { name: "kind", value: "branch" },
    { name: "hasRef", value: true },
    { name: "inputTokens", value: 1200 },
    { name: "reports", value: "two" },
    { name: "keyboard", value: "qwerty" },
    { name: "repoId", value: "r_1" },
    { name: "contentType", value: "text/plain" },
    { name: "maxBudgetUsd", value: 5 },
  ])("keeps the value of a field named $name", ({ name, value }) => {
    expect(entryOf("step", { [name]: value })).toMatchObject({ [name]: value });
  });

  it.each([
    "repoUrl",
    "authorization",
    "accessToken",
    "access_token",
    "branch",
    "filePath",
    "email",
    "content",
    "key",
    "apiKey",
    "ref",
    "repo",
    "prompt",
    "finding",
    "cookie",
    "password",
    "secret",
    "body",
  ])("drops the value of a field named %s", (name) => {
    expect(entryOf("step", { [name]: "plain-text" })).toMatchObject({ [name]: "<redacted>" });
  });

  it("drops a secret field of any value type", () => {
    expect(entryOf("step", { email: 42, filePath: { a: 1 } })).toMatchObject({
      email: "<redacted>",
      filePath: "<redacted>",
    });
  });
});

describe("log values", () => {
  it("leaves out a field whose value is undefined", () => {
    expect(entryOf("step", { note: undefined, email: undefined })).toEqual({ level: "error", message: "step" });
  });

  it("writes a Date as an ISO string", () => {
    expect(entryOf("step", { at: new Date("2026-12-13T10:00:00.000Z") })).toMatchObject({
      at: "2026-12-13T10:00:00.000Z",
    });
  });

  it("writes an invalid Date as <redacted> instead of throwing", () => {
    expect(entryOf("step", { at: new Date("nope") })).toMatchObject({ at: "<redacted>" });
  });

  it.each([
    { name: "a Map", value: new Map([["a", 1]]) },
    { name: "a Set", value: new Set(["a"]) },
    { name: "a function", value: () => 1 },
    { name: "a bigint", value: 10n },
  ])("writes $name as <redacted>", ({ value }) => {
    expect(entryOf("step", { value })).toMatchObject({ value: "<redacted>" });
  });

  it("cuts a string field at 500 characters", () => {
    const note = String(entryOf("step", { note: "word ".repeat(300) }).note);
    expect([note.length, note.endsWith("...")]).toEqual([503, true]);
  });

  it("cuts the message at 500 characters", () => {
    expect(String(entryOf("word ".repeat(300)).message)).toHaveLength(503);
  });

  it("walks objects three levels deep and hides what is below", () => {
    expect(entryOf("step", { a: { b: { c: { d: { e: "deep" } } } } })).toMatchObject({
      a: { b: { c: { d: "<redacted>" } } },
    });
  });
});

describe("log hides every other secret", () => {
  it.each([
    {
      name: "an email in the message",
      message: "mail to ana@example.com failed",
      fields: {},
      secret: "ana@example.com",
    },
    {
      name: "an email in a field",
      message: "mail failed",
      fields: { note: "ana@example.com" },
      secret: "ana@example.com",
    },
    {
      name: "a bearer token",
      message: "call failed",
      fields: { header: `${BEARER} ${BEARER_SECRET}` },
      secret: BEARER_SECRET,
    },
    {
      name: "a CLI token",
      message: "call failed",
      fields: { note: `got ${CLI_TOKEN}` },
      secret: CLI_TOKEN,
    },
    {
      name: "an Anthropic key",
      message: `call failed with ${ANTHROPIC_KEY}`,
      fields: {},
      secret: ANTHROPIC_KEY,
    },
    {
      name: "a repo URL in the message",
      message: "clone https://github.com/acme/vault.git failed",
      fields: {},
      secret: "acme/vault",
    },
    {
      name: "a repo URL in a field",
      message: "clone failed",
      fields: { detail: "see https://github.com/acme/vault" },
      secret: "acme/vault",
    },
    {
      name: "a field named prompt",
      message: "agent failed",
      fields: { prompt: "find the bug in vault" },
      secret: "find the bug",
    },
    {
      name: "a field named finding",
      message: "save failed",
      fields: { finding: { title: "SQL injection" } },
      secret: "SQL injection",
    },
    {
      name: "an absolute path",
      message: "read /work/repo/src/auth.ts failed",
      fields: {},
      secret: "/work/repo/src/auth.ts",
    },
    { name: "a relative path", message: "read src/lib/auth.ts failed", fields: {}, secret: "src/lib/auth.ts" },
    {
      name: "a path in a field",
      message: "read failed",
      fields: { detail: "ENOENT /home/runner/secret.env" },
      secret: "/home/runner",
    },
  ])("hides $name", ({ message, fields, secret }) => {
    expect(textOf(message, fields)).not.toContain(secret);
  });
});

describe("an error in a log call", () => {
  const chain = new Error(`outer ${OTHER}`, {
    cause: new TypeError("inner ana@example.com at https://github.com/acme/vault"),
  });

  it("is redacted", () => {
    const text = textOf("failed", { error: chain });
    expect([OTHER, "ana@example.com", "acme/vault"].filter((secret) => text.includes(secret))).toEqual([]);
  });

  it("keeps the error names in chain order", () => {
    expect(entryOf("failed", { error: chain }).error).toBe("Error: outer <id>\nTypeError: inner <email> at <url>");
  });

  it("stops the chain at 8 errors", () => {
    const deep = Array.from({ length: 12 }, (_, n) => n).reduceRight<Error | undefined>(
      (cause, n) => new Error(`level${n}`, { cause }),
      undefined,
    );
    const lines = String(entryOf("failed", { error: deep }).error).split("\n");
    expect([lines.length, lines.at(-1)]).toEqual([8, "Error: level7"]);
  });
});

describe("the cause field of an error log", () => {
  const stack = "frame ".repeat(1000);

  it("is not cut at 500 characters at error level", () => {
    expect(String(entryOf("failed", { cause: stack }).cause)).toHaveLength(stack.length);
  });

  it("is cut at 8000 characters with a marker when longer", () => {
    expect(String(entryOf("failed", { cause: "word ".repeat(3000) }).cause)).toHaveLength(8003);
  });

  it("is still cut at 500 characters at warn level", () => {
    expect(String(entryOf("failed", { cause: stack }, "warn").cause)).toHaveLength(503);
  });

  it("is still redacted at error level", () => {
    expect(textOf("failed", { cause: `at /work/repo/src/a.ts and ${OTHER}` })).not.toMatch(/work\/repo|99999999/);
  });
});

describe("log", () => {
  it.each(LEVELS)("writes one JSON line to console.%s and to no other level", (level) => {
    const spies = LEVELS.map((name) => [name, vi.spyOn(console, name).mockImplementation(() => undefined)] as const);
    log[level]("something happened", { scanId: SCAN });
    expect(Object.fromEntries(spies.map(([name, spy]) => [name, spy.mock.calls.length]))).toEqual({
      error: 0,
      warn: 0,
      info: 0,
      [level]: 1,
    });
    const line = String(spies.find(([name]) => name === level)?.[1].mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toEqual({ level, message: "something happened", scanId: SCAN });
  });
});
