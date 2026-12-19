import { describe, expect, it } from "vitest";
import { DismissalDetailsSchema } from "#/modules/finding/schemas";
import { asksWhatWasChecked } from "#/modules/finding/utils/finding-status";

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

describe("DismissalDetailsSchema", () => {
  it.each(["", "   "])("refuses the note %j", (note) => {
    expect(DismissalDetailsSchema.safeParse({ note }).success).toBe(false);
  });
});
