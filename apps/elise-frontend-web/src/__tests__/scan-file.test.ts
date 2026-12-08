import { environmentManager } from "@tanstack/react-query";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EngineFailure } from "#/lib/engine-failure";
import { isMissingScanFile, retryScanFile } from "#/modules/scan/utils/scan-file";

beforeAll(() => environmentManager.setIsServer(() => false));
afterAll(() => environmentManager.setIsServer(() => true));

describe("retryScanFile", () => {
  it.each([
    ["a missing file", new EngineFailure("EngineRefused", "File not found", { status: 404 }), false],
    ["an unreachable engine", new EngineFailure("EngineUnreachable", "No connection"), true],
  ])("after the first failure with %s, asks again: %s", (_name, error, again) => {
    expect(retryScanFile(0, error)).toBe(again);
  });
});

describe("isMissingScanFile", () => {
  it.each([
    ["a 404 refusal, whatever it says", new EngineFailure("EngineRefused", "Reworded", { status: 404 }), true],
    ["a 403 refusal", new EngineFailure("EngineRefused", "Forbidden", { status: 403 }), false],
    ["a timeout", new EngineFailure("EngineTimeout", "Slow"), false],
    ["a plain error that says File not found", new Error("File not found"), false],
  ])("decides on %s", (_name, error, missing) => {
    expect(isMissingScanFile(error)).toBe(missing);
  });
});
