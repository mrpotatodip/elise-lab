import { describe, expect, it } from "vitest";
import { scanNothingReportedText, scanProfileNote } from "#/modules/scan/utils/scan-profile-note";

describe("scanNothingReportedText", () => {
  it("never calls a Scan clean when its search was not complete", () => {
    expect(scanNothingReportedText("none")).toBe(
      "Nothing was reported, but the search was not complete. This is not a clean result.",
    );
  });

  it.each(["standard", null, undefined] as const)(
    "says nothing was reported, and that this proves nothing, when the check says %s",
    (met) => {
      expect(scanNothingReportedText(met)).toBe("Nothing was reported. That does not prove the code is safe.");
    },
  );
});

describe("scanProfileNote", () => {
  it("names the profile asked for and the profile met when the Scan ran as a smaller one", () => {
    expect(scanProfileNote("deep", "standard")).toEqual({
      kind: "lesser",
      badge: "Ran as Balanced",
      title: "Asked for Exhaustive. Ran as Balanced.",
      detail:
        "The extra work that Exhaustive needs did not run. The findings are kept. Run the Scan again for the full work.",
    });
  });

  it("calls the Focused profile a single pass", () => {
    expect(scanProfileNote("deep", "quick")?.title).toBe("Asked for Exhaustive. Ran as Focused, a single pass.");
  });

  it("says the work of no profile ran when the Scan met none", () => {
    expect(scanProfileNote("standard", "none")).toEqual({
      kind: "unmet",
      badge: "Did not run as asked",
      title: "Asked for Balanced. Its work did not run.",
      detail:
        "The search was not complete: this Scan did not do the standard work, or left part of the code unreviewed. The findings are kept, but they do not come from a full review, and no findings does not mean clean. Run the Scan again.",
    });
  });

  it("shows nothing new when the Scan met the profile it asked for", () => {
    expect(scanProfileNote("deep", "deep")).toBeNull();
  });

  it("shows nothing new when the Scan was not checked", () => {
    expect(scanProfileNote("deep", null)).toBeNull();
    expect(scanProfileNote("deep", undefined)).toBeNull();
  });
});
