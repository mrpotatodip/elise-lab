import { queryOptions } from "@tanstack/react-query";
import { fetchSourceAppInstalls, fetchSourceAppSlug, fetchSourceInstallRepos } from "../api";

export const sourceAppKeys = {
  all: ["source-app"] as const,
  repos: (installId: string) => [...sourceAppKeys.all, "repos", installId] as const,
  installs: () => [...sourceAppKeys.all, "installs"] as const,
  slug: () => [...sourceAppKeys.all, "slug"] as const,
};

export const sourceAppInstallsQuery = () =>
  queryOptions({ queryKey: sourceAppKeys.installs(), queryFn: () => fetchSourceAppInstalls() });

export const sourceInstallReposQuery = (installId: string) =>
  queryOptions({
    queryKey: sourceAppKeys.repos(installId),
    queryFn: () => fetchSourceInstallRepos({ data: { installId } }),
  });

export const sourceAppSlugQuery = () =>
  queryOptions({ queryKey: sourceAppKeys.slug(), queryFn: () => fetchSourceAppSlug(), staleTime: "static" });
