import { queryOptions } from "@tanstack/react-query";
import { readSessionFn, readSessionsFn } from "../api/session-fns";

const REFETCH_MS = 5_000;

export const sessionKeys = {
  all: ["session"] as const,
  one: (sessionId: string) => [...sessionKeys.all, sessionId] as const,
  list: () => [...sessionKeys.all, "list"] as const,
};

export const sessionQueries = {
  list: () => queryOptions({ queryKey: sessionKeys.list(), queryFn: () => readSessionsFn() }),
  one: (sessionId: string) =>
    queryOptions({
      queryKey: sessionKeys.one(sessionId),
      queryFn: () => readSessionFn({ data: { sessionId } }),
      refetchInterval: REFETCH_MS,
    }),
};
