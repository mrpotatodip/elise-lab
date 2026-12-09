import { queryOptions } from "@tanstack/react-query";
import { readSessionFn } from "../api/session-fns";

export const sessionKeys = {
  all: ["session"] as const,
  one: (sessionId: string) => [...sessionKeys.all, sessionId] as const,
};

export const sessionQueries = {
  one: (sessionId: string) =>
    queryOptions({
      queryKey: sessionKeys.one(sessionId),
      queryFn: () => readSessionFn({ data: { sessionId } }),
    }),
};
