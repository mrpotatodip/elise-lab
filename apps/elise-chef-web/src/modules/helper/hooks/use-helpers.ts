import { useQuery } from "@tanstack/react-query";
import { helperQueries } from "./helper-queries";

export const useHelpers = () => useQuery(helperQueries.list()).data;
