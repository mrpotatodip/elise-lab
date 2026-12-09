import { queryOptions } from "@tanstack/react-query";
import { listHelpersFn } from "../api/helper-fns";

const REFETCH_MS = 5_000;

export const helperKeys = {
  all: ["helper"] as const,
  list: () => [...helperKeys.all, "list"] as const,
};

export const helperQueries = {
  list: () =>
    queryOptions({ queryKey: helperKeys.list(), queryFn: () => listHelpersFn(), refetchInterval: REFETCH_MS }),
};
