import { describe, expect, it } from "vitest";
import { DismissalDetailsSchema } from "#/modules/finding/schemas";
import { asksWhatWasChecked, isLiveRisk } from "#/modules/finding/utils/finding-status";

describe("asksWhatWasChecked", () => {
  it.each([
    ["needs_validation", "false_positive", true],
    ["confirmed", "false_positive", false],
    ["needs_validation", "fixed", false],
    ["needs_validation", "open", false],
  ] as const)("a %s finding marked %s: %s", (status, decision, asks) => {
    expect(asksWhatWasChecked(status, decision)).toBe(asks);
  });
});

describe("isLiveRisk", () => {
  const end = "2026-12-28T12:00:00.000Z";

  it.each([
    ["accepted_risk", end, "2026-12-28T11:59:59.999Z", true],
    ["accepted_risk", end, end, false],
    ["false_positive", null, end, false],
  ] as const)("a %s that ends %s, at %s: %s", (status, acceptedUntil, now, live) => {
    expect(isLiveRisk({ status, acceptedUntil }, new Date(now))).toBe(live);
  });
});

describe("DismissalDetailsSchema", () => {
  it.each(["", "   "])("refuses the note %j", (note) => {
    expect(DismissalDetailsSchema.safeParse({ note }).success).toBe(false);
  });
});
