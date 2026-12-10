import { environmentManager } from "@tanstack/react-query";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EngineFailure, UNREADABLE_MESSAGE } from "#/lib/engine-failure";
import { isTimeout, READ_TIMEOUT_MESSAGE, retryRead, WRITE_TIMEOUT_MESSAGE, writeProblem } from "#/lib/engine-timeout";

describe("writeProblem", () => {
  it.each([
    ["a write that ran out of time", new EngineFailure("EngineTimeout", WRITE_TIMEOUT_MESSAGE), WRITE_TIMEOUT_MESSAGE],
    ["a read that ran out of time", new EngineFailure("EngineTimeout", READ_TIMEOUT_MESSAGE), READ_TIMEOUT_MESSAGE],
    [
      "a refusal",
      new EngineFailure("EngineRefused", "No role", { status: 403 }),
      "We couldn't start the audit. No role",
    ],
    [
      "a plain error with the timeout text",
      new Error(READ_TIMEOUT_MESSAGE),
      `We couldn't start the audit. ${READ_TIMEOUT_MESSAGE}`,
    ],
  ])("says what happened for %s", (_name, error, shown) => {
    expect(writeProblem("We couldn't start the audit.", error)).toBe(shown);
  });
});

beforeAll(() => environmentManager.setIsServer(() => false));
afterAll(() => environmentManager.setIsServer(() => true));

describe("retryRead", () => {
  it("never retries during server rendering", () => {
    environmentManager.setIsServer(() => true);
    const again = retryRead(0, new EngineFailure("EngineUnreachable", "No connection"));
    environmentManager.setIsServer(() => false);
    expect(again).toBe(false);
  });

  it.each([
    ["never retries a read that timed out", 0, new EngineFailure("EngineTimeout", READ_TIMEOUT_MESSAGE), false],
    ["retries a 500 a third time", 2, new EngineFailure("EngineRefused", "Down", { status: 500 }), true],
    ["stops after three retries", 3, new EngineFailure("EngineRefused", "Down", { status: 500 }), false],
    ["never retries an error that carries no kind", 0, new Error("Something went wrong. Try again."), false],
  ])("%s", (_name, failureCount, error, again) => {
    expect(retryRead(failureCount, error)).toBe(again);
  });
});

describe("retryRead with a failure kind", () => {
  it.each([
    ["NotSignedIn", new EngineFailure("NotSignedIn", "Not signed in"), false],
    ["a 404 refusal", new EngineFailure("EngineRefused", "Not found", { status: 404 }), false],
    ["a 503 refusal", new EngineFailure("EngineRefused", "Down", { status: 503 }), true],
    ["a timeout", new EngineFailure("EngineTimeout", READ_TIMEOUT_MESSAGE), false],
    ["an unreachable engine", new EngineFailure("EngineUnreachable", "No connection"), true],
    ["a broken contract", new EngineFailure("ContractBroken", "Wrong shape", { status: 502 }), false],
    ["an unreadable failure", new EngineFailure("Unreadable", UNREADABLE_MESSAGE), false],
  ])("decides on %s", (_name, error, again) => {
    expect(retryRead(0, error)).toBe(again);
  });

  it("stops after three retries even for a failure that can pass", () => {
    expect(retryRead(3, new EngineFailure("EngineUnreachable", "No connection"))).toBe(false);
  });

  it("treats a timeout kind as a timeout whatever its message says", () => {
    expect(isTimeout(new EngineFailure("EngineTimeout", "Reworded"))).toBe(true);
  });
});
