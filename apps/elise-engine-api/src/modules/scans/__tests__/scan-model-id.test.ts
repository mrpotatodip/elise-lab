import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ScanModelIdSchema } from "@repo/contracts/elise";

const CASES = resolve(__dirname, "../../../../../../packages/contracts/fixtures/scan-model-id/cases.json");
const { accepted, refused } = z
  .object({ accepted: z.array(z.string()), refused: z.array(z.string()) })
  .parse(JSON.parse(readFileSync(CASES, "utf8")));

describe("ScanModelIdSchema", () => {
  it.each(accepted)("accepts %j", (model) => {
    expect(ScanModelIdSchema.safeParse(model).success).toBe(true);
  });

  it.each(refused)("refuses %j", (model) => {
    expect(ScanModelIdSchema.safeParse(model).success).toBe(false);
  });
});
