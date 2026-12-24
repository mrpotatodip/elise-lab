import { describe, expect, it } from "vitest";
import { saveDecisions, type BulkDecision } from "#/modules/finding/utils/finding-bulk";
import type { FindingTriage } from "#/modules/finding/schemas";

const triage: FindingTriage = {
  status: "fixed",
  note: null,
  decidedBy: "Ada",
  updatedAt: "2026-12-03T00:00:00Z",
  acceptedUntil: null,
  duplicateOf: null,
};

describe("saveDecisions", () => {
  it("saves the rest when one is refused, and reports both", async () => {
    const batch = ["a", "b", "c", "d", "e", "f"].map((fingerprint): BulkDecision => ({ fingerprint, status: "fixed" }));

    const { saved, failures } = await saveDecisions(batch, ({ fingerprint }) =>
      fingerprint === "b" ? Promise.reject(new Error("refused")) : Promise.resolve(triage),
    );

    expect(saved.map((s) => s.fingerprint).toSorted()).toEqual(["a", "c", "d", "e", "f"]);
    expect(failures).toEqual([new Error("refused")]);
  });
});
