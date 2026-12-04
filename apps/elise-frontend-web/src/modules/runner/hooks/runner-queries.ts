import { queryOptions } from "@tanstack/react-query";
import { fetchCliAccess, fetchRunners } from "../api";
import { RUNNER_POLL_MS } from "../constants";
import type { Runner } from "../schemas";

export const runnerKeys = {
  all: ["runners"] as const,
  list: () => [...runnerKeys.all, "list"] as const,
  cliAccess: () => [...runnerKeys.all, "cli-access"] as const,
};

export const cliAccessQuery = () => queryOptions({ queryKey: runnerKeys.cliAccess(), queryFn: () => fetchCliAccess() });

// -----
// While a pairing code is waiting, the list asks again every few
// seconds, so the row turns to Connected as soon as the app pairs.
// A screen the person opened to pick a Runner says so with pollWhile.
// Otherwise it does not poll.
// -----
export const runnersQuery = (pollWhile: (runners: Runner[]) => boolean = () => false) =>
  queryOptions({
    queryKey: runnerKeys.list(),
    queryFn: () => fetchRunners(),
    refetchInterval: (query) => {
      const runners = query.state.data;
      if (!runners) return false;
      return runners.some((runner) => runner.state === "waiting") || pollWhile(runners) ? RUNNER_POLL_MS : false;
    },
  });
