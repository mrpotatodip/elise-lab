import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fakeBindings, TEST_TOKEN, testExecutionContext } from "#/__tests__/fake-bindings";
import { memoryScanRepo } from "#/__tests__/memory-scan-repo";
import { testDeps } from "#/__tests__/test-deps";
import { buildApp } from "#/index";

const ACCOUNT = "0b8c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4";

const app = buildApp(
  testDeps({
    scanRepo: () => memoryScanRepo().repo,
    monthSpend: () =>
      Effect.succeed({
        spentUsd: 0,
        scans: 0,
        tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        budgetOverrideUsd: null,
        budgetAllowanceUsd: null,
        platformSpentUsd: 0,
        platformReservedUsd: 0,
        ownKey: true,
        plan: null,
      }),
  }),
).app;

type StartBody = { profile?: string; effort?: string; model?: string };

const post = (body: StartBody) =>
  app.fetch(
    new Request("http://localhost/scans", {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}`, "x-account-id": ACCOUNT, "content-type": "application/json" },
      body: JSON.stringify({ repo: "https://github.com/octocat/Hello-World", ...body }),
    }),
    fakeBindings().env,
    testExecutionContext,
  );

const QueuedSchema = z.object({ data: z.object({ profile: z.string(), effort: z.string(), model: z.string() }) });
const ErrorSchema = z.object({ error: z.object({ message: z.string() }) });

describe("POST /scans: one Scan setting", () => {
  it.each([
    [{ profile: "quick" }, "profile: quick and deep were removed. Leave the profile out."],
    [{ profile: "deep" }, "profile: quick and deep were removed. Leave the profile out."],
    [{ effort: "low" }, "effort: every Scan runs at high effort. Leave the effort out."],
    [{ effort: "max" }, "effort: every Scan runs at high effort. Leave the effort out."],
  ])("refuses %o and says what to do", async (body, message) => {
    const res = await post(body);

    expect(res.status).toBe(400);
    expect(ErrorSchema.parse(await res.json()).error.message).toContain(message);
  });

  it.each([{}, { profile: "standard" }, { effort: "high" }])("stores %o as standard at high", async (body) => {
    const res = await post(body);

    expect(res.status).toBe(201);
    expect(QueuedSchema.parse(await res.json()).data).toMatchObject({ profile: "standard", effort: "high" });
  });

  it.each(["claude-opus-5-5", "claude-sonnet-4-5-20250929[1m]", "us.anthropic.claude-opus-4-1-v1:0"])(
    "accepts the model %s",
    async (model) => {
      const res = await post({ model });

      expect(res.status).toBe(201);
      expect(QueuedSchema.parse(await res.json()).data.model).toBe(model);
    },
  );

  it.each(["", "a model", "x';rm -rf /", "--dangerous", "m".repeat(101)])("refuses the model %j", async (model) => {
    expect((await post({ model })).status).toBe(400);
  });
});
