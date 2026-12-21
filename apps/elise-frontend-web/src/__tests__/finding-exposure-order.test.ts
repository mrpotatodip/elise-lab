import { describe, expect, it } from "vitest";
import { byExposureThenSeverity } from "#/modules/scan/utils/finding-exposure-order";

type Row = {
  id: string;
  severity: "critical" | "high" | "medium" | "low" | "informational" | null;
  needsLogin?: boolean | null;
};

const order = (rows: Row[]) => rows.toSorted(byExposureThenSeverity).map((row) => row.id);

describe("the order of Findings on the dashboard", () => {
  it("puts the ones that need no login first, then severity, with unknown exposure between", () => {
    const rows: Row[] = [
      { id: "e", severity: "critical", needsLogin: true },
      { id: "d", severity: "low", needsLogin: false },
      { id: "c", severity: "high", needsLogin: false },
      { id: "a", severity: "high" },
    ];

    expect(order(rows)).toEqual(["c", "d", "a", "e"]);
  });

  it("keeps the engine's order, which ends in identity, for Findings that tie", () => {
    const rows: Row[] = [
      { id: "z", severity: "low" },
      { id: "y", severity: "high" },
      { id: "a", severity: "low" },
      { id: "x", severity: null },
    ];

    expect(order(rows)).toEqual(["y", "z", "a", "x"]);
  });
});
