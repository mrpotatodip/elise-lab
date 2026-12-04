import { environmentManager } from "@tanstack/react-query";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EngineFailure, UNREADABLE_MESSAGE } from "#/lib/engine-failure";
import { isTimeout, READ_TIMEOUT_MESSAGE, retryRead, WRITE_TIMEOUT_MESSAGE, writeProblem } from "#/lib/engine-timeout";

describe("writeProblem", () => {
  it.each([
    ["a write that ran out of time", WRITE_TIMEOUT_MESSAGE, WRITE_TIMEOUT_MESSAGE],
    ["a read before the write that ran out of time", READ_TIMEOUT_MESSAGE, READ_TIMEOUT_MESSAGE],
    ["a refusal", "No role", "We couldn't start the audit. No role"],
  ])("says what happened for %s", (_name, message, shown) => {
    expect(writeProblem("We couldn't start the audit.", new Error(message))).toBe(shown);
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
    ["never retries a read that timed out", 0, READ_TIMEOUT_MESSAGE, false],
    ["retries another failure a third time", 2, "Engine error 500", true],
    ["stops after three retries", 3, "Engine error 500", false],
  ])("%s", (_name, failureCount, message, again) => {
    expect(retryRead(failureCount, new Error(message))).toBe(again);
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
