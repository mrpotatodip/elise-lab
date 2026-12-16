import { describe, expect, it } from "vitest";
import { EngineFailure } from "#/lib/engine-failure";
import { crossCheckRefusal } from "#/modules/repo/utils/repo-cross-check-refusal";

const refused = (message: string, status: number, code?: string) =>
  new EngineFailure("EngineRefused", message, { status, code });

describe("crossCheckRefusal", () => {
  it.each([
    [refused("any words", 400, "cross_check_needs_two_repos"), "Add a second repository to this project first."],
    [
      refused("any words", 400, "cross_check_runner_not_connected"),
      "That computer is not connected. Open Elise on it and try again.",
    ],
    [
      refused("any words", 400, "cross_check_runner_too_old"),
      "Elise on that computer is too old for a cross-check. Update it and try again.",
    ],
    [
      refused("any words", 409, "cross_check_already_running"),
      "A cross-check of this project is already waiting or running.",
    ],
    [refused("Project not found", 404, "NOT_FOUND"), "This project no longer exists. Reload the page."],
    [refused("Forbidden", 403, "FORBIDDEN"), "Your role can't start scans, so it can't start a cross-check."],
    [
      refused("Your plan has no scans left this month", 429, "NO_ACTIVE_PLAN"),
      "Your plan has no scans left this month",
    ],
    [
      refused("any words", 403, "FREE_OWNER_ONLY"),
      "On Free only the account owner can start a cross-check. Ask the account owner.",
    ],
    [new Error("network down"), "network down"],
  ])("says %s in plain words", (error, plain) => {
    expect(crossCheckRefusal(error)).toBe(plain);
  });

  it("does not read the engine's message text", () => {
    expect(crossCheckRefusal(refused("at least two Repos", 400, "VALIDATION_ERROR"))).toBe("at least two Repos");
  });
});
