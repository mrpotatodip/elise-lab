import { describe, expect, it } from "vitest";
import { repoProofSplit } from "#/modules/repo/utils/repo-proof-split";

describe("repoProofSplit", () => {
  it("keeps a finding with no severity out of the proven list", () => {
    const findings = [
      { id: "rated", severity: "high" as const },
      { id: "unrated", severity: null },
      { id: "minor", severity: "informational" as const },
    ];

    const { proven, toCheck } = repoProofSplit(findings);

    expect({ proven: proven.map((f) => f.id), toCheck: toCheck.map((f) => f.id) }).toEqual({
      proven: ["rated", "minor"],
      toCheck: ["unrated"],
    });
  });
});
