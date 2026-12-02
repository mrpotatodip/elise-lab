import { GITLAB_ADDRESS_MESSAGE, GITLAB_ADDRESS_PATTERN, GitlabAddressSchema } from "@repo/contracts/elise";
import type { SourceProvider } from "#/providers/port";

export const gitlabProvider = {
  id: "gitlab",
  capabilities: { canListRepos: false, hasBranches: true, isArchive: false, cloudScans: false },
  addressPattern: GITLAB_ADDRESS_PATTERN,
  addressMessage: GITLAB_ADDRESS_MESSAGE,
  fixedBranch: null,
  host: (address: string): string => GitlabAddressSchema.parse(address).host,
  canonical: (address: string): string => GitlabAddressSchema.parse(address).path.toLowerCase(),
  display: (address: string): string => {
    const { host, path } = GitlabAddressSchema.parse(address);
    return `https://${host}/${path}`;
  },
} as const satisfies SourceProvider;
