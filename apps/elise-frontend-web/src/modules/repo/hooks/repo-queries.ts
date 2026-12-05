import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { repoReadKeys } from "#/lib/repo-reads";
import { fetchRemovedRepos, fetchRepoFindings } from "../api";
import type { RepoFindingsFilter } from "../schemas";

export { repoQuery, reposQuery } from "#/lib/repo-reads";

export const repoKeys = {
  ...repoReadKeys,
  removed: () => [...repoKeys.all, "removed"] as const,
  findings: (repoId: string, filter: RepoFindingsFilter) => [...repoKeys.detail(repoId), "findings", filter] as const,
};

export const removedReposQuery = () =>
  queryOptions({ queryKey: repoKeys.removed(), queryFn: () => fetchRemovedRepos() });

export const repoFindingsQuery = (repoId: string, filter: RepoFindingsFilter = {}) =>
  infiniteQueryOptions({
    queryKey: repoKeys.findings(repoId, filter),
    queryFn: ({ pageParam }) =>
      fetchRepoFindings({ data: { repoId, ...filter, cursor: pageParam === "" ? undefined : pageParam } }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
