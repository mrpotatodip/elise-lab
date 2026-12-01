import type { DECIDED_PROBLEMS_STATUSES } from "#/modules/decided-problems/constants";

export type DecidedProblem = {
  fingerprint: string;
  title: string;
  class: string;
  file: string | null;
  status: (typeof DECIDED_PROBLEMS_STATUSES)[number];
};

export type OpenProblem = {
  fingerprint: string;
  title: string;
  class: string;
  file: string | null;
  severity: "critical" | "high" | "medium" | "low" | "informational" | null;
};
