import { describe, expect, it } from "vitest";
import { ScanStatusSchema } from "@repo/contracts/elise";
import { CreateScanInputSchema } from "#/modules/scan/schemas";
import { scanCreateBodyOf } from "#/modules/scan/utils/scan-create-body";
import { scanModelChange } from "#/modules/scan/utils/scan-model-change";

const REPO = "https://github.com/acme/app";

describe("a new Scan", () => {
  it.each([
    ["no setting", {}],
    ["an old quick Scan's options", { profile: "quick", effort: "low" }],
    ["an old deep Scan's options", { profile: "deep", effort: "max" }],
  ])("asks for standard at high effort and no model, given %s", (_, old) => {
    const body = scanCreateBodyOf(CreateScanInputSchema.parse({ ...old, repo: REPO }));

    expect(body).toMatchObject({ profile: "standard", effort: "high" });
    expect(body).not.toHaveProperty("model");
  });

  it("sends the model the person named", () => {
    const plan = CreateScanInputSchema.parse({ repo: REPO, model: "claude-haiku-5-5" });

    expect(scanCreateBodyOf(plan)).toMatchObject({ model: "claude-haiku-5-5" });
  });
});

describe("scanModelChange", () => {
  it.each([
    [
      "claude-haiku-5-5",
      "claude-sonnet-5-5",
      "The model changed, from Claude Sonnet 5.5 to Claude Haiku 5.5. Some differences can come from that.",
    ],
    ["claude-sonnet-5-5", "claude-sonnet-5-5", null],
    ["claude-sonnet-5-5", undefined, null],
    ["default", "claude-sonnet-5-5", null],
    ["claude-sonnet-5-5", "default", null],
  ])("says when %s follows %s", (model, previous, said) => {
    expect(scanModelChange(model, previous)).toBe(said);
  });
});

describe("a Scan's model in a response", () => {
  it("reads a model ID this build does not list", () => {
    expect(ScanStatusSchema.pick({ model: true }).safeParse({ model: "claude-next-9" }).success).toBe(true);
  });
});
