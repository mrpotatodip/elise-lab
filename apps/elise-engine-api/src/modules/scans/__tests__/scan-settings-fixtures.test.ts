import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SCAN_EFFORTS, SCAN_MODELS } from "#/constants";

const FIXTURE = resolve(__dirname, "../../../../../../packages/contracts/fixtures/scan-settings/settings.json");

describe("the models and efforts the engine takes", () => {
  it("are the ones the CLI offers", () => {
    expect(JSON.parse(readFileSync(FIXTURE, "utf8"))).toEqual({
      models: [...SCAN_MODELS],
      efforts: [...SCAN_EFFORTS],
    });
  });
});
