import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseAgentUsage, sumOrNull } from "#/modules/scan-phases";

const FIXTURE = resolve(__dirname, "../../../../../../packages/contracts/fixtures/usage-line/cases.json");
const CASES = z
  .array(
    z.object({
      name: z.string(),
      line: z.record(z.string(), z.unknown()),
      scanUsage: z.record(z.string(), z.unknown()),
    }),
  )
  .min(1)
  .parse(JSON.parse(readFileSync(FIXTURE, "utf8")));

const result = {
  type: "result",
  subtype: "success",
  is_error: false,
  duration_ms: 91000,
  num_turns: 14,
  total_cost_usd: 0.4132,
  usage: {
    input_tokens: 1200,
    output_tokens: 5400,
    cache_read_input_tokens: 250000,
    cache_creation_input_tokens: 31000,
  },
};

describe("parseAgentUsage", () => {
  it("reads tokens, cost, turns and duration from the agent's report", () => {
    expect(parseAgentUsage(JSON.stringify(result))).toEqual({
      inputTokens: 1200,
      outputTokens: 5400,
      cacheReadTokens: 250000,
      cacheWriteTokens: 31000,
      costUsd: 0.4132,
      turns: 14,
      durationMs: 91000,
    });
  });

  it("takes the last line of a streamed log, after the lines of the run", () => {
    const stream = [
      JSON.stringify({ type: "system", subtype: "init" }),
      JSON.stringify({ type: "assistant", message: { content: [] } }),
      JSON.stringify(result),
    ].join("\n");

    expect(parseAgentUsage(`${stream}\n`)).toMatchObject({ costUsd: 0.4132, turns: 14 });
  });

  it("skips a stray line before the report", () => {
    expect(parseAgentUsage(`warning: something\n${JSON.stringify(result)}\n`)?.outputTokens).toBe(5400);
  });

  it("counts a missing token field as zero", () => {
    expect(parseAgentUsage(JSON.stringify({ total_cost_usd: 0.1, usage: { output_tokens: 7 } }))).toMatchObject({
      inputTokens: 0,
      outputTokens: 7,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: null,
    });
  });

  it.each(["", "not json", "{}", "[]", '{"result":"done"}'])("returns null for %j", (log) => {
    expect(parseAgentUsage(log)).toBeNull();
  });

  it.each(CASES)("reads the line the Runner writes: $name", ({ line, scanUsage }) => {
    expect(parseAgentUsage(JSON.stringify(line))).toStrictEqual(scanUsage);
  });
});

describe("sumOrNull", () => {
  it.each([
    [[3, null, 4], 7],
    [[null, null], null],
    [[], null],
  ])("adds the numbers that are there in %j", (values, expected) => {
    expect(sumOrNull(values)).toBe(expected);
  });
});
