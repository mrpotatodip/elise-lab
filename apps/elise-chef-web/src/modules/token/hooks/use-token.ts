import { useSuspenseQuery } from "@tanstack/react-query";
import { tokenQueries } from "./token-queries";

export const useSuspenseTokens = () => useSuspenseQuery(tokenQueries.list()).data;
