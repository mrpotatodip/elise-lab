import { DEFAULT_SOURCE_PROVIDER } from "@repo/contracts/elise";
import type { SourceProvider } from "#/providers/port";
import { githubProvider } from "#/providers/github";
import { gitlabProvider } from "#/providers/gitlab";
import { gitlabShProvider } from "#/providers/gitlab-sh";
import { tanstackProvider } from "#/providers/tanstack";
import { uploadProvider } from "#/providers/upload";

export const SOURCE_PROVIDERS = {
  github: githubProvider,
  gitlab: gitlabProvider,
  "gitlab-sh": gitlabShProvider,
  tanstack: tanstackProvider,
  upload: uploadProvider,
} as const satisfies Readonly<Partial<Record<SourceProvider["id"], SourceProvider>>>;

export type SourceProviderId = keyof typeof SOURCE_PROVIDERS;

export const SOURCE_PROVIDER_IDS =
  // SAFETY: the keys of SOURCE_PROVIDERS are exactly the SourceProviderId union, and it has at least one.
  Object.keys(SOURCE_PROVIDERS) as [SourceProviderId, ...SourceProviderId[]];

export const DEFAULT_SOURCE_PROVIDER_ID = DEFAULT_SOURCE_PROVIDER satisfies SourceProviderId;

export const sourceProviderOf = (id: SourceProviderId): SourceProvider => SOURCE_PROVIDERS[id];
