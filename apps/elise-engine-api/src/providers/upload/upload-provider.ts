import { UPLOAD_APP_NAME_MESSAGE, UPLOAD_APP_NAME_PATTERN } from "@repo/contracts/elise";
import type { SourceProvider } from "#/providers/port";

export const uploadProvider = {
  id: "upload",
  capabilities: { canListRepos: false, hasBranches: false, isArchive: true, cloudScans: false },
  addressPattern: UPLOAD_APP_NAME_PATTERN,
  addressMessage: UPLOAD_APP_NAME_MESSAGE,
  fixedBranch: "upload",
  host: (): null => null,
  canonical: (address: string): string => address.toLowerCase(),
  display: (address: string): string => address,
} as const satisfies SourceProvider;
