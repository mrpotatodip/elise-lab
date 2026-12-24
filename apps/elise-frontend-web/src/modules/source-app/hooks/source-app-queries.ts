import { queryOptions } from "@tanstack/react-query";
import { fetchSourceAppInstalls, fetchSourceAppSlug, fetchSourceInstallRepos, fetchSourcePull } from "../api";
import { SOURCE_PULL_POLL_MS } from "../constants";
import type { SourcePullSearch } from "../schemas";

export const sourceAppKeys = {
  all: ["source-app"] as const,
  repos: (installId: string) => [...sourceAppKeys.all, "repos", installId] as const,
  installs: () => [...sourceAppKeys.all, "installs"] as const,
  slug: () => [...sourceAppKeys.all, "slug"] as const,
  pull: (search: SourcePullSearch) => [...sourceAppKeys.all, "pull", search.install, search.repo, search.pr] as const,
};

export const sourcePullQuery = (search: SourcePullSearch) =>
  queryOptions({
    queryKey: sourceAppKeys.pull(search),
    queryFn: () => fetchSourcePull({ data: search }),
    refetchInterval: ({ state }) => {
      const status = state.data?.scan?.status;
      return status === "queued" || status === "running" ? SOURCE_PULL_POLL_MS : false;
    },
  });

export const sourceAppInstallsQuery = () =>
  queryOptions({ queryKey: sourceAppKeys.installs(), queryFn: () => fetchSourceAppInstalls() });

export const sourceInstallReposQuery = (installId: string) =>
  queryOptions({
    queryKey: sourceAppKeys.repos(installId),
    queryFn: () => fetchSourceInstallRepos({ data: { installId } }),
  });

export const sourceAppSlugQuery = () =>
  queryOptions({ queryKey: sourceAppKeys.slug(), queryFn: () => fetchSourceAppSlug(), staleTime: "static" });
