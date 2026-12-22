import {
  TANSTACK_ADDRESS_MESSAGE,
  TANSTACK_ADDRESS_PATTERN,
  TANSTACK_HOST,
  TanstackAddressSchema,
} from "@repo/contracts/elise";
import type { SourceProvider } from "#/providers/port";

export const tanstackProvider = {
  id: "tanstack",
  capabilities: { canListRepos: false, hasBranches: true, isArchive: false, cloudScans: false },
  addressPattern: TANSTACK_ADDRESS_PATTERN,
  addressMessage: TANSTACK_ADDRESS_MESSAGE,
  fixedBranch: null,
  runnerSource: "tanstack",
  host: (): string => TANSTACK_HOST,
  canonical: (address: string): string => {
    const { owner, name } = TanstackAddressSchema.parse(address);
    return `${owner}/${name}`.toLowerCase();
  },
  display: (address: string): string => {
    const { owner, name } = TanstackAddressSchema.parse(address);
    return `https://${TANSTACK_HOST}/@${owner}/${name}`;
  },
} as const satisfies SourceProvider;
