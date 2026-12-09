import { useSuspenseQuery } from "@tanstack/react-query";
import { instructionsQueries } from "./instructions-queries";

export const useSuspenseInstructions = () => useSuspenseQuery(instructionsQueries.list()).data;
