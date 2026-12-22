import { describe, expect, it } from "vitest";
import { SOURCE_APP_SETUP_CODE_MAX } from "@repo/contracts/elise";
import { SourceAppSetupSearchSchema } from "#/modules/source-app/schemas";
import { sourceAppInstallUrl } from "#/modules/source-app/utils";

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
