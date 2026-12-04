import type { GitSourceProvider, SourceProviderLink } from "#/providers/port";

const GIT = String.raw`\.[gG][iI][tT]`;
const GITHUB_ADDRESS = new RegExp(
  String.raw`^https:\/\/github\.com\/(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}(?:${GIT})?\/?$)[\w.-]+?(?<!${GIT})(?:${GIT})?\/?$`,
);
const GITHUB_PREFIX = "https://github.com/";
const GIT_SUFFIX = new RegExp(String.raw`(?:${GIT})?\/?$`);

// -----
// A pasted link is read loosely: no scheme, http or
// www still name the repository.
// -----
const GITHUB_LINK =
  /^(?:https?:\/\/)?(?:www\.)?github\.com\/(?!\.{1,2}\/)([\w.-]+)\/(?!\.{1,2}(?:\.git)?\/?$)([\w.-]+?)(?<!\.git)(?:\.git)?\/?$/i;

function githubLinkOf(text: string): SourceProviderLink | null {
  const match = GITHUB_LINK.exec(text.trim());
  if (!match) return null;
  return { url: `${GITHUB_PREFIX}${match[1]}/${match[2]}`, label: `${match[1]}/${match[2]}` };
}

export const githubProvider = {
  id: "github",
  label: "GitHub",
  available: true,
  capabilities: { canListRepos: true, hasBranches: true, isArchive: false, cloudScans: true },
  address: {
    pattern: GITHUB_ADDRESS,
    message: "That doesn't look like a GitHub repository link. Use the form https://github.com/owner/name.",
    example: "https://github.com/owner/name",
    linkOf: githubLinkOf,
    nameOf: (address: string) => address.replace(GITHUB_PREFIX, "").replace(GIT_SUFFIX, ""),
    searchPlaceholder: "Search your repositories or paste a GitHub link",
    emptyNote: "Paste the link to a public GitHub repository to scan it.",
    linkNote: "Public repository, from the link",
    repoNote: "Public repository",
  },
  Help: null,
  ArchivePicker: null,
  RepoPanel: null,
} as const satisfies GitSourceProvider;
