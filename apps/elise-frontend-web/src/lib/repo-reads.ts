import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { RepoDetailSchema, RepoListSchema, RepoParamSchema } from "@repo/contracts/elise";
import { engineJson } from "#/lib/engine-client";
import { REPO_QUERY_ROOT } from "#/lib/query-roots";
import { engineAuth } from "#/modules/auth/server/session";

export const repoReadKeys = {
  all: REPO_QUERY_ROOT,
  list: () => [...REPO_QUERY_ROOT, "list"] as const,
  details: () => [...REPO_QUERY_ROOT, "detail"] as const,
  detail: (repoId: string) => [...REPO_QUERY_ROOT, "detail", repoId] as const,
};

export const fetchRepos = createServerFn({ method: "GET" }).handler(async () =>
  engineJson(RepoListSchema, "/repos", {}, await engineAuth()),
);

export const fetchRepo = createServerFn({ method: "GET" })
  .validator(RepoParamSchema)
  .handler(async ({ data }) => engineJson(RepoDetailSchema, `/repos/${data.repoId}`, {}, await engineAuth()));

export const reposQuery = () =>
  queryOptions({ queryKey: repoReadKeys.list(), queryFn: () => fetchRepos(), refetchOnWindowFocus: "always" });

export const repoQuery = (repoId: string) =>
  queryOptions({
    queryKey: repoReadKeys.detail(repoId),
    queryFn: () => fetchRepo({ data: { repoId } }),
    refetchInterval: (query) =>
      query.state.data?.history.some((s) => s.status === "queued" || s.status === "running") ? 5000 : false,
  });

export const invalidateRepoReads = (queryClient: QueryClient) =>
  Promise.all(
    [repoReadKeys.list(), repoReadKeys.details()].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
