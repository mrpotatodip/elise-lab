import { describe, expect, it } from "vitest";
import { repoCommitUrl, repoSiteName } from "#/lib/repo-site-name";

describe("repoCommitUrl", () => {
  it.each([
    ["GitHub", "https://github.com/acme/app", "https://github.com/acme/app/commit/abc123"],
    ["a GitLab server", "https://git.example.com/team/app.git", "https://git.example.com/team/app/commit/abc123"],
    [
      "TanStack Source, which opens a commit as a tree",
      "https://source.tanstack.com/@acme/app",
      "https://source.tanstack.com/@acme/app/tree/abc123",
    ],
  ])("links a commit on %s", (_, url, link) => {
    expect(repoCommitUrl(url, "abc123")).toBe(link);
  });
});

describe("repoSiteName", () => {
  it.each([
    ["a GitHub repository", "https://github.com/acme/app", "GitHub"],
    ["a gitlab.com repository", "https://gitlab.com/elise3313247/elisetest", "GitLab"],
    ["a nested gitlab.com path", "https://gitlab.com/acme/team/app.git", "GitLab"],
    ["a TanStack Source repository", "https://source.tanstack.com/@acme/app", "TanStack Source"],
    ["a company GitLab server", "https://Git.Example.com/team/app", "git.example.com"],
    ["an address with no host", "not a link", "the code host"],
  ])("names the site of %s", (_, url, name) => {
    expect(repoSiteName(url)).toBe(name);
  });
});
