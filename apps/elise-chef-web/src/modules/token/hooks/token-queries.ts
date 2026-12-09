import { queryOptions } from "@tanstack/react-query";
import { listTokensFn } from "../api/token-fns";

export const tokenKeys = {
  all: ["token"] as const,
  list: () => [...tokenKeys.all, "list"] as const,
};

export const tokenQueries = {
  list: () => queryOptions({ queryKey: tokenKeys.list(), queryFn: () => listTokensFn() }),
};
