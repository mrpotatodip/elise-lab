import { environmentManager } from "@tanstack/react-query";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EngineFailure } from "#/lib/engine-failure";
import { isMissingScanFile, retryScanFile } from "#/modules/scan/utils/scan-file";

beforeAll(() => environmentManager.setIsServer(() => false));
afterAll(() => environmentManager.setIsServer(() => true));

describe("retryScanFile", () => {
  it.each([
    ["File not found", false],
    ["This file is no longer stored", false],
    ["Network error", true],
  ])("after the first failure with %s, asks again: %s", (message, again) => {
    expect(retryScanFile(0, new Error(message))).toBe(again);
  });
});

describe("isMissingScanFile", () => {
  it.each([
    ["a 404 refusal, whatever it says", new EngineFailure("EngineRefused", "Reworded", { status: 404 }), true],
    ["a 403 refusal", new EngineFailure("EngineRefused", "Forbidden", { status: 403 }), false],
    ["a timeout", new EngineFailure("EngineTimeout", "Slow"), false],
    ["an old error with the message", new Error("File not found"), true],
  ])("decides on %s", (_name, error, missing) => {
    expect(isMissingScanFile(error)).toBe(missing);
  });
});
