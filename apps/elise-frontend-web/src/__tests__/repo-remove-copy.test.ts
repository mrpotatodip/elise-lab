import { describe, expect, it } from "vitest";
import { canRemoveRepos, repoRemoveCopy } from "#/modules/repo/utils/repo-remove-copy";

const GIT_TEXT =
  "It leaves your list, the overview's Repo count and open findings. Its Scans stay and adding it again brings them back.";

describe("repoRemoveCopy", () => {
  it("asks about a git repo without mentioning zips", () => {
    expect(repoRemoveCopy("acme/api", false)).toMatchObject({ title: "Remove acme/api?", description: GIT_TEXT });
  });

  it("adds that an upload app's zips are deleted for good", () => {
    expect(repoRemoveCopy("Billing", true).description).toBe(`${GIT_TEXT} Its zips are deleted for good.`);
  });

  it.each([
    ["a listed git repo", false, false, "Remove this Repo", /every branch.*Scans stay.*brings them back/],
    ["a listed upload app", true, false, "Remove this Repo", /Scans stay.*zips are deleted for good/],
    ["a removed git repo", false, true, "This Repo is removed", /not on your list.*History\.$/],
    ["a removed upload app", true, true, "This Repo is removed", /restoring does not bring them back/],
  ] as const)("describes %s on the panel", (_name, isArchive, removed, title, description) => {
    const { panel } = repoRemoveCopy("acme/api", isArchive, removed);
    expect(panel.title).toBe(title);
    expect(panel.description).toMatch(description);
  });
});

describe("canRemoveRepos", () => {
  it.each([
    ["an admin", ["company:repos:delete", "company:team:members:read"], true],
    ["a member", ["company:team:members:read"], false],
    ["no powers", [], false],
  ] as const)("is %s", (_name, powers, expected) => {
    expect(canRemoveRepos(powers)).toBe(expected);
  });
});
