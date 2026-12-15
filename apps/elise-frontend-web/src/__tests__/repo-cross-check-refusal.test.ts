import { describe, expect, it } from "vitest";
import { crossCheckRefusal } from "#/modules/repo/utils/repo-cross-check-refusal";

describe("crossCheckRefusal", () => {
  it.each([
    ["A Cross-check needs a Project with at least two Repos", "Add a second repository to this project first."],
    [
      "runner_id: this runner is not connected to the account",
      "That computer is not connected. Open Elise on it and try again.",
    ],
    [
      "runner_id: this Runner is too old to run a Cross-check. Update the Runner and try again",
      "Elise on that computer is too old for a cross-check. Update it and try again.",
    ],
    ["Project not found", "This project no longer exists. Reload the page."],
    ["Forbidden", "Your role can't start scans, so it can't start a cross-check."],
    ["Your plan has no scans left this month", "Your plan has no scans left this month"],
  ])("says %s in plain words", (engine, plain) => {
    expect(crossCheckRefusal(engine)).toBe(plain);
  });
});
