import { queryOptions } from "@tanstack/react-query";
import { listHelpersFn } from "../api/helper-fns";

// A Mac that sleeps says nothing, so the page asks.
const REFETCH_MS = 5_000;

export const helperQueries = {
  list: () => queryOptions({ queryKey: ["helper"], queryFn: () => listHelpersFn(), refetchInterval: REFETCH_MS }),
};
