import { queryOptions } from "@tanstack/react-query";
import { SIGNAL_QUERY_ROOT } from "#/lib/query-roots";
import { fetchSignals, fetchSignalsSettings } from "../api";

export const signalKeys = {
  all: SIGNAL_QUERY_ROOT,
  settings: () => [...signalKeys.all, "settings"] as const,
  repo: (repo: string) => [...signalKeys.all, "repo", repo] as const,
};

export const signalsSettingsQuery = () =>
  queryOptions({
    queryKey: signalKeys.settings(),
    queryFn: () => fetchSignalsSettings(),
  });

export const signalsQuery = (repo: string) =>
  queryOptions({
    queryKey: signalKeys.repo(repo),
    queryFn: () => fetchSignals({ data: { repo } }),
  });
