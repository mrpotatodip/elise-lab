import { queryOptions } from "@tanstack/react-query";
import { REPO_QUERY_ROOT } from "#/lib/query-roots";
import { fetchPickRepos, fetchPlan, fetchPlanOffers } from "../api";

export const planKeys = {
  all: ["plan"] as const,
  offers: () => [...planKeys.all, "offers"] as const,
  details: () => [...planKeys.all, "details"] as const,
};

export const planPickReposQuery = () =>
  queryOptions({ queryKey: [...REPO_QUERY_ROOT, "free-pick"] as const, queryFn: () => fetchPickRepos() });

export const planQuery = () =>
  queryOptions({
    queryKey: planKeys.details(),
    queryFn: () => fetchPlan(),
  });

export const planOffersQuery = () =>
  queryOptions({
    queryKey: planKeys.offers(),
    queryFn: () => fetchPlanOffers(),
  });
