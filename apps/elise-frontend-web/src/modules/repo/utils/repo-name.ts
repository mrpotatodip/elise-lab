import { repoSiteName } from "#/lib/repo-site-name";
import { DEFAULT_SOURCE_PROVIDER_ID, sourceProviderOfAddress } from "#/providers/registry";

// -----
// A Repo's name on screen, read by the provider its address
// belongs to. An address no provider knows shows as it is.
// -----
export const repoName = (url: string) => sourceProviderOfAddress(url)?.address.nameOf(url) || url;

export const repoListName = (url: string) => {
  const provider = sourceProviderOfAddress(url)?.id;
  const plain = provider === undefined || provider === DEFAULT_SOURCE_PROVIDER_ID || !url.startsWith("http");
  return plain ? repoName(url) : `${repoName(url)} (${repoSiteName(url)})`;
};
