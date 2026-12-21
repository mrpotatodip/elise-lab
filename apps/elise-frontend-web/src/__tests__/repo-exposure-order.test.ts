import { describe, expect, it } from "vitest";
import { byExposureSeverityIdentity } from "#/modules/repo/utils/repo-exposure-order";

type Row = {
  fingerprint: string;
  severity: "critical" | "high" | "medium" | "low" | "informational" | null;
  needsLogin?: boolean | null;
};

const order = (rows: Row[]) => rows.toSorted(byExposureSeverityIdentity).map((row) => row.fingerprint);

describe("the order of a Branch's Findings", () => {
  const rows: Row[] = [
    { fingerprint: "e", severity: "critical", needsLogin: true },
    { fingerprint: "d", severity: "low", needsLogin: false },
    { fingerprint: "c", severity: "high", needsLogin: false },
    { fingerprint: "b", severity: "high", needsLogin: false },
    { fingerprint: "a", severity: "high" },
  ];

  it("puts the ones that need no login first, then severity, then identity, with unknown exposure between", () => {
    expect(order(rows)).toEqual(["b", "c", "d", "a", "e"]);
  });

  it("gives the same order whatever order the Findings arrive in", () => {
    expect(order(rows.toReversed())).toEqual(order(rows));
  });

  it("orders Findings without the new fields by severity, then identity", () => {
    const plain: Row[] = [
      { fingerprint: "z", severity: "low" },
      { fingerprint: "y", severity: null },
      { fingerprint: "x", severity: "high" },
      { fingerprint: "w", severity: "low" },
    ];

    expect(order(plain)).toEqual(["x", "w", "z", "y"]);
  });
});
