import { and, eq, isNull, type SQL } from "drizzle-orm";
import { scanRepos } from "@repo/db-elise/schema";
import {
  DEFAULT_SOURCE_PROVIDER_ID,
  SOURCE_PROVIDER_IDS,
  sourceProviderOf,
  type SourceProviderId,
} from "#/providers/registry";

const provider = sourceProviderOf(DEFAULT_SOURCE_PROVIDER_ID);

export const canonicalRepo = (url: string): string => provider.canonical(url);

export const displayRepoUrl = (url: string): string => provider.display(url);

export type RepoIdentity = { provider: SourceProviderId; host: string | null; canonical: string };

export const repoIdentityOf = (url: string, id: SourceProviderId = DEFAULT_SOURCE_PROVIDER_ID): RepoIdentity => {
  const parser = sourceProviderOf(id);
  return { provider: id, host: parser.host(url), canonical: parser.canonical(url) };
};

export const displayRepoUrlOf = (url: string, id: SourceProviderId = DEFAULT_SOURCE_PROVIDER_ID): string =>
  sourceProviderOf(id).display(url);

export const sameRepoIdentity = (accountId: string, identity: RepoIdentity): SQL | undefined =>
  and(
    eq(scanRepos.tenantId, accountId),
    eq(scanRepos.provider, identity.provider),
    identity.host === null ? isNull(scanRepos.host) : eq(scanRepos.host, identity.host),
    eq(scanRepos.canonical, identity.canonical),
  );

const providerIdOfName = (name: string): SourceProviderId | undefined =>
  SOURCE_PROVIDER_IDS.find((id) => sourceProviderOf(id).addressPattern.test(name));

export const sameRepoNamed = (accountId: string, name: string): SQL | undefined =>
  sameRepoIdentity(accountId, repoIdentityOf(name, providerIdOfName(name)));
