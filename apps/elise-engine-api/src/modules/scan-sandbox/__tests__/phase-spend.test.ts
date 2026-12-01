import { describe, expect, it } from "vitest";
import type { Meter } from "#/modules/scan-sandbox/types";
import { phaseSpends } from "#/modules/scan-sandbox/utils";

const meter = (spentUsd: number, inputTokens: number): Meter => ({
  budgetUsd: 20,
  spentUsd,
  inputTokens,
  outputTokens: inputTokens * 2,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

describe("phaseSpends", () => {
  it("gives each Phase the meter's reading at its end minus its start, and the Phases add up to the meter", () => {
    const current = meter(9, 90);
    const spends = phaseSpends(
      [
        { phase: "recon", meter: meter(0, 0) },
        { phase: "hunt", meter: meter(1.5, 10) },
        { phase: "check", meter: meter(5.5, 50) },
      ],
      current,
    );

    expect(spends.map((spend) => [spend.phase, spend.costUsd, spend.inputTokens])).toEqual([
      ["recon", 1.5, 10],
      ["hunt", 4, 40],
      ["check", 3.5, 40],
    ]);
    expect(spends.reduce((sum, spend) => sum + spend.costUsd, 0)).toBeCloseTo(current.spentUsd);
  });

  it("keeps a Scan that stopped after one Phase to that Phase", () => {
    expect(phaseSpends([{ phase: "recon", meter: meter(0, 0) }], meter(2, 5)).map((spend) => spend.phase)).toEqual([
      "recon",
    ]);
  });
});
