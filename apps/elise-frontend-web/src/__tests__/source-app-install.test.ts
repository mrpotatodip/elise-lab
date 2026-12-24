import { describe, expect, it } from "vitest";
import { SOURCE_APP_SETUP_CODE_MAX } from "@repo/contracts/elise";
import { SourceAppSetupSearchSchema, SourcePullSearchSchema } from "#/modules/source-app/schemas";
import { sourceAppInstallUrl, sourceCheckCapOf } from "#/modules/source-app/utils";

describe("the link that starts the install on TanStack Source", () => {
  it("points at the app's page on Source", () => {
    expect(sourceAppInstallUrl("elise-lab")).toBe("https://source.tanstack.com/apps/elise-lab");
  });

  it.each([undefined, "", "  ", "../settings", "a/b", "a?b=1", "A B", "-x"])(
    "gives no link for the slug %j, so a bad setting never builds a link",
    (slug) => {
      expect(sourceAppInstallUrl(slug)).toBeNull();
    },
  );
});

describe("the link on a pull request card that opens Elise", () => {
  it("reads the install, the repo and the pull request number the engine put in it", () => {
    expect(SourcePullSearchSchema.parse({ install: "42", repo: "Acme/Widgets", pr: "7" })).toEqual({
      install: "42",
      repo: "acme/widgets",
      pr: 7,
    });
  });

  it.each([
    { install: "42", repo: "acme", pr: "7" },
    { install: "42", repo: "acme/widgets/extra", pr: "7" },
    { install: "42", repo: "acme/widgets", pr: "0" },
    { install: "42", repo: "acme/widgets", pr: "x" },
    { repo: "acme/widgets", pr: "7" },
  ])("refuses %j", (search) => {
    expect(SourcePullSearchSchema.safeParse(search).success).toBe(false);
  });
});

describe("the setup URL Source sends the installer back to", () => {
  it("reads the setup code and the install ID", () => {
    expect(SourceAppSetupSearchSchema.parse({ code: " abc ", install: "42" })).toEqual({
      code: "abc",
      install: "42",
    });
  });

  it.each([
    { name: "a missing code", search: {} },
    { name: "an empty code", search: { code: "  " } },
    { name: "a code over the limit", search: { code: "x".repeat(SOURCE_APP_SETUP_CODE_MAX + 1) } },
  ])("drops $name, so the page shows no Connect button", ({ search }) => {
    expect(SourceAppSetupSearchSchema.parse(search).code).toBeUndefined();
  });
});

describe("the Budget cap typed for a repo's pull request check", () => {
  it.each([
    { text: "24", cap: 24 },
    { text: " 5.5 ", cap: 5.5 },
    { text: "1", cap: 1 },
    { text: "1,5", cap: 1.5 },
    { text: "$10", cap: 10 },
  ])("reads $text as $cap", ({ text, cap }) => {
    expect(sourceCheckCapOf(text)).toBe(cap);
  });

  it.each(["", "abc", "0", "0.5", "24.01", "25", "-3", "Infinity", "10.555", "1e1", "0x10", "1,500"])(
    "refuses %j, so the engine never gets a cap over the limit",
    (text) => {
      expect(sourceCheckCapOf(text)).toBeNull();
    },
  );
});
