import { describe, expect, it } from "vitest";
import { findingExposureNotes } from "#/modules/scan/utils/finding-exposure-notes";

describe("the exposure notes of a Finding", () => {
  it("say nothing for a Finding without the new fields", () => {
    expect(findingExposureNotes({})).toEqual([]);
  });

  it("say whether a login is needed, mark the severity as an estimate, and give the repo with its source", () => {
    const notes = findingExposureNotes({
      needsLogin: false,
      estimatedSeverity: "high",
      missingRepo: { name: "acme/api", file: "src/a.ts", line: 3, quote: 'import api from "acme/api"' },
    });

    expect(notes).toEqual([
      "Needs no login: anyone can reach it.",
      "Likely severity: high. This is an estimate, and the Verdict ignores it.",
      'The server code looks to be in acme/api, named at src/a.ts:3: import api from "acme/api"',
    ]);
  });
});
