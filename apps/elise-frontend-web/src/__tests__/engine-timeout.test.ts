import { describe, expect, it } from "vitest";
import { READ_TIMEOUT_MESSAGE, retryRead, WRITE_TIMEOUT_MESSAGE, writeProblem } from "#/lib/engine-timeout";

describe("writeProblem", () => {
  it.each([
    ["a write that ran out of time", WRITE_TIMEOUT_MESSAGE, WRITE_TIMEOUT_MESSAGE],
    ["a read before the write that ran out of time", READ_TIMEOUT_MESSAGE, READ_TIMEOUT_MESSAGE],
    ["a refusal", "No role", "We couldn't start the audit. No role"],
  ])("says what happened for %s", (_name, message, shown) => {
    expect(writeProblem("We couldn't start the audit.", new Error(message))).toBe(shown);
  });
});

describe("retryRead", () => {
  it.each([
    ["never retries a read that timed out", 0, READ_TIMEOUT_MESSAGE, false],
    ["retries another failure a third time", 2, "Engine error 500", true],
    ["stops after three retries", 3, "Engine error 500", false],
  ])("%s", (_name, failureCount, message, again) => {
    expect(retryRead(failureCount, new Error(message))).toBe(again);
  });
});
