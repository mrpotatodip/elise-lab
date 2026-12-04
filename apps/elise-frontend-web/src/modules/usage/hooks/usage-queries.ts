import { queryOptions } from "@tanstack/react-query";
import { fetchSettingsChanges, fetchUsage } from "../api";

export const usageKeys = {
  all: ["usage"] as const,
  month: () => [...usageKeys.all, "month"] as const,
  changes: () => [...usageKeys.all, "changes"] as const,
};

export const settingsChangesQuery = () =>
  queryOptions({
    queryKey: usageKeys.changes(),
    queryFn: () => fetchSettingsChanges(),
  });

export const usageQuery = () =>
  queryOptions({
    queryKey: usageKeys.month(),
    queryFn: () => fetchUsage(),
    refetchInterval: (query) => ((query.state.data?.reservedUsd ?? 0) > 0 ? 30_000 : false),
    refetchOnWindowFocus: "always",
  });
