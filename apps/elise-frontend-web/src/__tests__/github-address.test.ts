import { describe, expect, it } from "vitest";
import { githubProvider } from "#/providers/github/github-provider";

// -----
// The engine, the dashboard and the Runner read a GitHub address
// alike (ADR 0008): one trailing '.git' in any case is stripped,
// then a name that still ends in '.git' is refused; an owner or a
// name is never empty, '.' or '..'. Twin of the engine's
// repo-identity.oracle.test.ts and the Runner's providers/github.rs.
// -----
const { pattern, nameOf, linkOf } = githubProvider.address;

describe("GitHub address", () => {
  it.each([
    ["https://github.com/o/n", "o/n"],
    ["https://github.com/o/n.git", "o/n"],
    ["https://github.com/o/n.GIT", "o/n"],
    ["https://github.com/o/n/", "o/n"],
    ["https://github.com/o/n.git/", "o/n"],
    ["https://github.com/.o/.n", ".o/.n"],
    ["https://github.com/o/...", "o/..."],
  ])("accepts %s", (address, name) => {
    expect(pattern.test(address)).toBe(true);
    expect(nameOf(address)).toBe(name);
  });

  it.each([
    "https://github.com/o/n.git.git",
    "https://github.com/o/n.GIT.GIT",
    "https://github.com/o/.git",
    "https://github.com/o/..git",
    "https://github.com/o/.",
    "https://github.com/o/..",
    "https://github.com/o/../",
    "https://github.com/./n",
    "https://github.com/../n",
    "https://github.com/o/",
    "https://github.com//n",
    "https://github.com/o/n//",
    "https://github.com/o/n.git//",
  ])("refuses %s", (address) => {
    expect(pattern.test(address)).toBe(false);
  });

  it.each([
    ["github.com/o/n.GIT", { url: "https://github.com/o/n", label: "o/n" }],
    ["http://www.github.com/o/n/", { url: "https://github.com/o/n", label: "o/n" }],
    ["github.com/o/n.git.git", null],
    ["github.com/o/.git", null],
    ["github.com/o/..", null],
    ["github.com/../n", null],
  ])("reads the pasted link %s", (text, link) => {
    expect(linkOf(text)).toEqual(link);
  });
});
