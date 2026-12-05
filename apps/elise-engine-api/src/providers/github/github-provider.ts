import type { SourceProvider } from "#/providers/port";

const GIT = String.raw`\.[gG][iI][tT]`;
const GITHUB_ADDRESS = new RegExp(
  String.raw`^https:\/\/github\.com\/(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}(?:${GIT})?\/?$)[\w.-]+?(?<!${GIT})(${GIT})?\/?$`,
);
const GITHUB_PREFIX = /^https:\/\/github\.com\//;
const GIT_SUFFIX = new RegExp(String.raw`(${GIT})?\/?$`);

export const githubProvider = {
  id: "github",
  capabilities: { canListRepos: true, hasBranches: true, isArchive: false, cloudScans: true },
  addressPattern: GITHUB_ADDRESS,
  addressMessage: "A GitHub address looks like https://github.com/owner/name",
  fixedBranch: null,
  host: (): string => "github.com",
  canonical: (address: string): string => address.replace(GITHUB_PREFIX, "").replace(GIT_SUFFIX, "").toLowerCase(),
  display: (address: string): string => address.replace(GIT_SUFFIX, ""),
} as const satisfies SourceProvider;
