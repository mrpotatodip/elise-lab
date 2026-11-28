import { DEMO_REPO_OWNER } from "#/modules/demo/constants";
import { canonicalRepo } from "#/modules/scan-ledger";
import { DEFAULT_SOURCE_PROVIDER_ID, type SourceProviderId } from "#/providers/registry";

export const demoRepoUrlOf = (slug: string): string => `https://github.com/${DEMO_REPO_OWNER}/${slug}`;

export const isDemoRepoAddress = (url: string, provider: SourceProviderId = DEFAULT_SOURCE_PROVIDER_ID): boolean =>
  provider === DEFAULT_SOURCE_PROVIDER_ID && canonicalRepo(url).startsWith(`${DEMO_REPO_OWNER}/`);
