import { queryOptions } from "@tanstack/react-query";
import { listInstructionsFn } from "../api/instructions-fns";

export const instructionsKeys = {
  all: ["instructions"] as const,
  list: () => [...instructionsKeys.all, "list"] as const,
};

export const instructionsQueries = {
  list: () => queryOptions({ queryKey: instructionsKeys.list(), queryFn: () => listInstructionsFn() }),
};
