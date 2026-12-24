import type { CrossCheckRefusalCodeValue } from "@repo/contracts/elise";

export const REPO_CROSS_CHECK_REFUSALS = {
  cross_check_needs_two_repos: "Add a second repository to this project first.",
  cross_check_runner_not_connected: "That computer is not connected. Open Elise on it and try again.",
  cross_check_runner_too_old: "Elise on that computer is too old for a cross-check. Update it and try again.",
  cross_check_already_running: "A cross-check of this project is already waiting or running.",
} as const satisfies Record<CrossCheckRefusalCodeValue, string>;

export const REPO_COVERED_FIRST_COPY = (count: number) =>
  `Listed first: ${count} that another repository seems to cover. Check the cited line before you decide.`;

const withReason = (lead: string, reason: string | null) => (reason ? `${lead} ${reason}` : lead);

export const REPO_CROSS_CHECK_LAST_RUN = {
  running: "A cross-check of this project is waiting or running.",
  failed: (reason: string | null) => withReason("The last cross-check failed.", reason),
  stopped: (reason: string | null) => withReason("The last cross-check was stopped.", reason),
} as const;

export const REPO_CROSS_CHECK_NOT_FOUND = "This project no longer exists. Reload the page.";
export const REPO_CROSS_CHECK_FORBIDDEN = "Your role can't start scans, so it can't start a cross-check.";

export const REPO_CROSS_CHECK_OWNER_ONLY =
  "On Free only the account owner can start a cross-check. Ask the account owner.";

export const REPO_CROSS_CHECK_COPY = {
  trigger: "Cross-check…",
  start: "Start cross-check",
  starting: "Starting…",
  queued: "Cross-check queued on your computer.",
  noComputer: "No computer is connected. Open Elise on one and try again.",
  computer: "Computer",
  description: (repoCount: number) =>
    `Reads the open findings of the ${repoCount} repositories in this project against each other, on your computer and your own Claude. Every repository must be checked out on that computer. The result is a hint on each finding: it changes no status and no decision.`,
} as const;

export const REPO_ROLE_COPY = {
  none: "Set role…",
  current: (role: string) => `Role: ${role}`,
  description:
    "What this repository is in the project, like frontend or api. A cross-check uses it to tell the repositories apart. Leave it empty to clear it.",
  label: "Role",
  placeholder: "For example: frontend",
  save: "Save role",
  clear: "Clear role",
  saving: "Saving…",
} as const;
