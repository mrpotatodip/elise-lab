import { queryOptions } from "@tanstack/react-query";
import { listTokensFn } from "../api/token-fns";

export const tokenQueries = {
  list: () => queryOptions({ queryKey: ["token"], queryFn: () => listTokensFn() }),
};
