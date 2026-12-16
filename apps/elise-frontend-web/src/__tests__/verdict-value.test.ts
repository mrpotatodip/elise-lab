import { describe, expect, it } from "vitest";
import { VerdictSchema } from "#/modules/scan/schemas";

describe("VerdictSchema answer", () => {
  it("reads a needs_review answer", () => {
    const answer = {
      verdict: "needs_review",
      commit: "a".repeat(40),
      reasons: [],
      scans: { required: 1, counted: 1, ids: ["s1"] },
      limits: { critical: 0, high: 0, medium: 3 },
      counts: { critical: 0, high: 0, medium: 0, low: 0, informational: 0, needsValidation: 1 },
      open: [],
      accepted: [],
      dismissed: [],
    };

    expect(VerdictSchema.safeParse(answer).data?.verdict).toBe("needs_review");
  });
});
