import { queryOptions } from "@tanstack/react-query";
import { fetchSourceAppInstalls, fetchSourceAppSlug } from "../api";

export const sourceAppKeys = {
  all: ["source-app"] as const,
  installs: () => [...sourceAppKeys.all, "installs"] as const,
  slug: () => [...sourceAppKeys.all, "slug"] as const,
};

export const sourceAppInstallsQuery = () =>
  queryOptions({ queryKey: sourceAppKeys.installs(), queryFn: () => fetchSourceAppInstalls() });

export const sourceAppSlugQuery = () =>
  queryOptions({ queryKey: sourceAppKeys.slug(), queryFn: () => fetchSourceAppSlug(), staleTime: "static" });
