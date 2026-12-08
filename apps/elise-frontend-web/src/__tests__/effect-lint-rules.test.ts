import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const APP = resolve(__dirname, "../..");

const lint = (source: string): string => {
  const dir = mkdtempSync(join(tmpdir(), "elise-lint-"));
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({
      jsPlugins: [
        { name: "anti-slop", specifier: join(APP, "tools/oxlint/anti-slop/index.ts") },
        { name: "anti-slop-effect", specifier: join(APP, "../../packages/oxlint-effect/index.ts") },
      ],
      rules: { "anti-slop/require-server-fn-session": "error", "anti-slop-effect/no-effect-import": "error" },
    }),
  );
  writeFileSync(join(dir, "file.ts"), source);
  const run = spawnSync(join(APP, "node_modules/.bin/oxlint"), ["-c", join(dir, "config.json"), join(dir, "file.ts")], {
    encoding: "utf8",
  });
  rmSync(dir, { recursive: true, force: true });
  return run.stdout + run.stderr;
};

const serverFn = (handler: string) =>
  `import { createServerFn } from "@tanstack/react-start";\nexport const read = createServerFn({ method: "GET" }).handler(${handler});\n`;

describe("require-server-fn-session", () => {
  it("catches a server function with no session check", () => {
    expect(lint(serverFn("async () => runEngine(Effect.succeed(1))"))).toContain("never checks the session");
  });

  it.each([
    ["engineAuth()", "async () => { const auth = await engineAuth(); return auth; }"],
    ["requireSession()", "async () => requireSession()"],
    ["withSession()", "async () => runEngine(withSession((session) => doIt(session.token)))"],
    ["yield* engineAuthEffect", "async () => runEngine(Effect.gen(function* () { return yield* engineAuthEffect; }))"],
    [
      "yield* requireSessionEffect",
      "async () => runEngine(Effect.gen(function* () { return yield* requireSessionEffect; }))",
    ],
  ])("accepts %s", (_name, handler) => {
    expect(lint(serverFn(handler))).toBe("");
  });

  it("does not take a mention of the Effect without yield* as a check", () => {
    expect(lint(serverFn("async () => { const unused = engineAuthEffect; return 1; }"))).toContain(
      "never checks the session",
    );
  });
});

describe("no-effect-import", () => {
  it("blocks a value import of effect", () => {
    expect(lint('import { Effect } from "effect";\nexport const run = Effect.succeed(1);\n')).toContain(
      "Effect runs in server code only",
    );
  });

  it("allows a type-only import", () => {
    expect(lint('import type { Effect } from "effect";\nexport type Run = Effect.Effect<number>;\n')).toBe("");
  });
});
