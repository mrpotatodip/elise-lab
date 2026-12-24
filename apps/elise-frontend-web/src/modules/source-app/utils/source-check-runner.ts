import { runnerPickable, runnerShownState, type Runner } from "#/modules/runner";
import type { SourceRepoCheck } from "../schemas";

export const isOthersCheck = (check: SourceRepoCheck | null, runners: readonly Runner[]): boolean =>
  check?.enabled === true && !runners.some((runner) => runner.id === check.runnerId && runnerPickable(runner));

export const startingRunnerId = (check: SourceRepoCheck | null, runners: readonly Runner[], nowMs: number): string => {
  const mine = runners.filter(runnerPickable);
  const chosen = mine.find((runner) => runner.id === check?.runnerId);
  const running = mine.find((runner) => runnerShownState(runner, nowMs) === "connected");
  return (chosen ?? running ?? mine[0])?.id ?? "";
};

type RepoWithCheck = { repo: string; check: SourceRepoCheck | null };

export const sourceChecksSummary = (repos: readonly RepoWithCheck[], runners: readonly Runner[], nowMs: number) => {
  const on = repos.flatMap(({ check }) => (check?.enabled ? [check.runnerId] : []));
  if (on.length === 0)
    return { variant: "warning", label: "No check on", detail: "No repository is checked yet." } as const;
  const used = runners.filter((runner) => on.includes(runner.id));
  const stopped = used.filter((runner) => runnerShownState(runner, nowMs) !== "connected");
  const label = `On for ${on.length} ${on.length === 1 ? "repository" : "repositories"}`;
  if (stopped.length > 0)
    return {
      variant: "warning",
      label,
      detail: `${stopped.map(({ name }) => name).join(", ")} ${stopped.length === 1 ? "is" : "are"} not running, so new pull requests there are not scanned.`,
    } as const;
  const detail = used.length > 0 ? `Runs on ${used.map(({ name }) => name).join(", ")}.` : null;
  return { variant: "success", label, detail } as const;
};
