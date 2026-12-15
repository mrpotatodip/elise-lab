import type { CrossCheckRefusalCodeValue, CrossCheckResultSaved } from "@repo/contracts/elise";

export const CROSS_CHECK_PROJECT_NOT_FOUND = "Project not found";
export const CROSS_CHECK_REPO_NOT_IN_PROJECT = "A Repo the result names is not in this Project";
export const CROSS_CHECK_JOB_NEEDS_TWO_REPOS = "A Cross-check needs a Project with at least two Repos";
export const CROSS_CHECK_RUNNER_NOT_CONNECTED = "runner_id: this runner is not connected to the account";
export const CROSS_CHECK_RUNNER_TOO_OLD =
  "runner_id: this Runner is too old to run a Cross-check. Update the Runner and try again";
export const CROSS_CHECK_FINDING_NOT_FOUND = "A Finding the result judges is not held by its Repo";
export const CROSS_CHECK_NO_CLAIMED_JOB = "No Cross-check is running for this Project on this Runner";
export const CROSS_CHECK_FORBIDDEN = "Forbidden";

export const CROSS_CHECK_ALREADY_RUNNING = "A Cross-check of this Project is already waiting or running";
export const CROSS_CHECK_JOB_EXPIRED = "The Cross-check did not finish in time and was closed";
export const CROSS_CHECK_JOB_UNREADABLE = "The Cross-check job could not be read";
export const CROSS_CHECK_ONE_ACTIVE_INDEX = "uq_scan_cross_check_jobs_active_project";

export const CROSS_CHECK_JOB_WINDOW_MS = 2 * 60 * 60 * 1000;

export const CROSS_CHECK_NOTHING_RECORDED: CrossCheckResultSaved = {
  recorded: false,
  stored: 0,
  downgraded: 0,
  dropped: 0,
};

export const CROSS_CHECK_NEEDS_TWO_REPOS_CODE = "cross_check_needs_two_repos" satisfies CrossCheckRefusalCodeValue;
export const CROSS_CHECK_RUNNER_NOT_CONNECTED_CODE =
  "cross_check_runner_not_connected" satisfies CrossCheckRefusalCodeValue;
export const CROSS_CHECK_RUNNER_TOO_OLD_CODE = "cross_check_runner_too_old" satisfies CrossCheckRefusalCodeValue;
export const CROSS_CHECK_ALREADY_RUNNING_CODE = "cross_check_already_running" satisfies CrossCheckRefusalCodeValue;
