import {
  TANSTACK_ADDRESS_MESSAGE,
  TANSTACK_ADDRESS_PATTERN,
  TANSTACK_HOST,
  TanstackAddressSchema,
} from "@repo/contracts/elise";
import type { GitSourceProvider, SourceProviderLink } from "#/providers/port";
import { TanstackScanHelp } from "./tanstack-scan-help";

const SCHEME = /^(?:https?:\/\/)?/i;

function tanstackLinkOf(text: string): SourceProviderLink | null {
  const parsed = TanstackAddressSchema.safeParse(text.trim().replace(SCHEME, "https://"));
  if (!parsed.success) return null;
  const { owner, name } = parsed.data;
  return { url: `https://${TANSTACK_HOST}/@${owner}/${name}`, label: `${owner}/${name}` };
}

export const tanstackProvider = {
  id: "tanstack",
  label: "TanStack Source",
  available: true,
  capabilities: { canListRepos: false, hasBranches: true, isArchive: false, cloudScans: false },
  address: {
    pattern: TANSTACK_ADDRESS_PATTERN,
    message: TANSTACK_ADDRESS_MESSAGE,
    example: `https://${TANSTACK_HOST}/@owner/name`,
    linkOf: tanstackLinkOf,
    nameOf: (address: string) => {
      const parsed = TanstackAddressSchema.safeParse(address);
      return parsed.success ? `${parsed.data.owner}/${parsed.data.name}` : "";
    },
    searchPlaceholder: "Search your repositories or paste a TanStack Source link",
    emptyNote: "Paste the link to a TanStack Source repository to scan it.",
    linkNote: "TanStack Source repository, from the link",
    repoNote: "TanStack Source repository, scanned on your Runner",
  },
  Help: TanstackScanHelp,
  ArchivePicker: null,
  RepoPanel: null,
} as const satisfies GitSourceProvider;
