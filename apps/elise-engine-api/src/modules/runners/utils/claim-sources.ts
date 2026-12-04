import { RUNNER_JOB_SOURCE_VALUES, type RunnerJobSourceValue } from "@repo/contracts/elise";

export const claimSourcesOf = (reported?: readonly string[]): RunnerJobSourceValue[] =>
  RUNNER_JOB_SOURCE_VALUES.filter((source) => source === "git" || reported?.includes(source));
