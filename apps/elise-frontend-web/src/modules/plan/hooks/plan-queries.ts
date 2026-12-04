import { queryOptions } from "@tanstack/react-query";
import { fetchPickRepos, fetchPlan, fetchPlanOffers } from "../api";

export const planKeys = {
  all: ["plan"] as const,
  offers: () => [...planKeys.all, "offers"] as const,
  details: () => [...planKeys.all, "details"] as const,
  pickRepos: () => [...planKeys.all, "pick-repos"] as const,
};

export const planPickReposQuery = () =>
  queryOptions({ queryKey: planKeys.pickRepos(), queryFn: () => fetchPickRepos() });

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
