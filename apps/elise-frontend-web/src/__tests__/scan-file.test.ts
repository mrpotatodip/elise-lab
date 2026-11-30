import { describe, expect, it } from "vitest";
import { retryScanFile } from "#/modules/scan/utils/scan-file";

describe("retryScanFile", () => {
  it.each([
    ["File not found", false],
    ["This file is no longer stored", false],
    ["Network error", true],
  ])("after the first failure with %s, asks again: %s", (message, again) => {
    expect(retryScanFile(0, new Error(message))).toBe(again);
  });
});
