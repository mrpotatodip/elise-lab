import { describe, expect, it } from "vitest";
import { EVIDENCE_FILE_REFERENCE } from "#/modules/scan/utils/scan-evidence-files";

describe("EVIDENCE_FILE_REFERENCE", () => {
  it.each([
    ["bodyParser.json() and urlencoded() run first", []],
    ["see session.js:36-41 for the check", ["session.js:36-41"]],
    ["read app/config/env.json, then server.js.", ["app/config/env.json", "server.js"]],
  ])("finds the files in %j", (text, files) => {
    expect(text.match(EVIDENCE_FILE_REFERENCE) ?? []).toEqual(files);
  });
});
