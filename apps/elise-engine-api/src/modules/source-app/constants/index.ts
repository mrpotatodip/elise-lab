import type { FindingSeverityValue } from "@repo/contracts/elise";

// -----
// TanStack Source's app routes
// -----
export const SOURCE_API_BASE_URL = "https://source.tanstack.com/api/v1";
export const SOURCE_REQUEST_TIMEOUT_MS = 10_000;
export const SOURCE_APP_NOT_CONFIGURED_MESSAGE = "The TanStack Source app is not set up on this server";
export const SOURCE_APP_INSTALL_TAKEN = "This install already belongs to another Account";
export const SOURCE_REPO_NOT_IN_INSTALL = "repo: this repo is not included in the install";
export const SOURCE_INSTALL_NOT_FOUND = "This install does not belong to this Account";
export const SOURCE_CHECK_NOT_FOUND = "Pull request check not found";
export const SOURCE_CHECK_RUNNER_NOT_YOURS =
  "runnerId: pick one of your own connected Runners. Only a Runner's owner can turn the check on with it";
export const SOURCE_CHECK_TURN_OFF_FORBIDDEN =
  "Only the Runner owner or an Account admin can turn the pull request check off";
export const SOURCE_PULL_START_ACTIONS: readonly string[] = [
  "opened",
  "reopened",
  "ready_for_review",
  "synchronize",
  "edited",
];
export const SOURCE_PULL_END_ACTIONS: readonly string[] = ["closed", "merged"];
export const SOURCE_STATUS_TEXT_MAX = 140;
export const SOURCE_PULL_NOT_FOUND = "Pull request not found. It may be closed, or its repo has no check turned on";
export const SOURCE_PULL_START_FORBIDDEN =
  "Only the signed-in Runner owner of this repo's check can start a Scan of this pull request";
export const SOURCE_PULL_FORK_REFUSED =
  "Elise does not scan pull requests from forks: a fork controls its own branches, so the diff against its base cannot be trusted";
export const PULL_CARD_KEY = "elise-check";
export const PULL_CARD_TITLE = "Elise pull request check";
export const PULL_CARD_SEVERITIES: readonly FindingSeverityValue[] = [
  "critical",
  "high",
  "medium",
  "low",
  "informational",
];
export const PULL_CARD_STATE_LABEL = { pending: "Pending", success: "Passed", failure: "Failed" } as const;
export const SOURCE_SETUP_CODE_REFUSED_STATUSES: readonly number[] = [400, 404, 410, 422];
export const SOURCE_PULL_NOT_STARTED_TEXT = "Elise could not start the Scan for this pull request";
export const SOURCE_PULL_PENDING_TEXT = "Elise is scanning this pull request";
export const SOURCE_PULL_STALLED_TEXT = "The Elise Scan stopped reporting, so this pull request was not read";
export const SOURCE_PULL_CLAIM_STALE_MS = 2 * 60 * 1000;
export const SOURCE_WEBHOOK_ANSWER_MS = 8 * 1000;
export const SOURCE_PULL_UNSTARTED_RETRY_MS = 30 * 60 * 1000;
export const SOURCE_CHECK_TAKEN =
  "This check is already on, set up by another Runner owner. Only they or an Account admin can turn it off";
export const SOURCE_PULL_FORK_STATUS_TEXT =
  "Elise does not scan pull requests from forks, so this one was not read. A fork controls its own branches, so a diff against its base cannot be trusted";
export const SOURCE_PULL_SCANNED_OTHER_COMMIT_TEXT =
  "The Elise Scan did not read this pull request's head commit, so it was not read";
export const SOURCE_SCAN_TEXT = {
  queued: "Waiting for the Runner to take the Scan",
  running: "The Scan is running",
  succeeded: "The Scan finished. Open it to see the result",
  failed: "The Scan failed, so this pull request was not read",
  stopped: "The Scan was stopped, so this pull request was not read",
} as const;
export const SOURCE_BELOW_BLOCKING_SEVERITIES: readonly (string | null)[] = ["low", "informational"];
export const SOURCE_APP_SETUP_CODE_INVALID =
  "The setup code is not valid, or it was already used. Install the app again.";
export const SOURCE_PULL_BASE_CHECK_CRON = "*/5 * * * *";
export const SOURCE_RECHECK_AT_ONCE = 4;
export const SOURCE_BASE_RECHECK_LIMITS = { pulls: 100, startWithinMs: 3 * 60 * 1000 } as const;
export const SOURCE_STATUS_RECHECK_LIMITS = { pulls: 300, startWithinMs: 10 * 60 * 1000 } as const;
