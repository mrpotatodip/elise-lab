import { useSuspenseQuery } from "@tanstack/react-query";
import { sessionQueries } from "./session-queries";

export const useSuspenseSession = (sessionId: string) => useSuspenseQuery(sessionQueries.one(sessionId)).data;
export const useSuspenseSessions = () => useSuspenseQuery(sessionQueries.list()).data;
