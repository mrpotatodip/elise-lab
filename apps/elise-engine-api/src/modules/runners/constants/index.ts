import { FREE_RUNNERS_MAX, RUNNER_SPEND_LIMIT_MAX_USD } from "@repo/contracts/elise";

// -----
// Messages
// -----
export const RUNNER_PAIRING_INVALID = "This pairing code is invalid or has expired";
export const RUNNER_NOT_FOUND = "Runner not found";
export const RUNNER_FREE_LIMIT = `Free holds ${FREE_RUNNERS_MAX} Runners, and a pairing code that is still waiting counts. Remove one to add another.`;
export const RUNNER_LOGIN_INVALID = "This login code is invalid or has expired";
export const RUNNER_LOGIN_LIMITED = "Too many login requests; try again in a minute";
export const RUNNER_LOGIN_CLEANUP_BATCH = 100;
export const RUNNER_LOGIN_VERIFY_PATH = "/device";
export const RUNNER_NOTICE_PATH = "/settings/providers";
export const RUNNER_LOGIN_USER_CODE_LENGTH = 8;

// -----
// Codes and tokens
// -----
export const RUNNER_PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const RUNNER_PAIRING_CODE_LENGTH = 12;
export const RUNNER_PAIRING_GROUP_LENGTH = 4;
export const RUNNER_TOKEN_PREFIX = "elr_";

// -----
// Runner mailbox
// -----
export const RUNNER_SEEN_SAVE_EVERY_MS = 60_000;
export const RUNNER_NOTE_TRIES = 3;
export const RUNNER_NOTE_UNKNOWN = -1;
export const RUNNER_MAILBOX_SCANS_KEPT = 20;
export const RUNNER_MAILBOX_RECORD_KEY = "mailbox";
export const RUNNER_REMOVE_HALF_DONE = "The Runner was not removed, and it may show as offline. Try removing it again.";

// -----
// Scan on a Runner
// -----
export const RUNNER_MAX_BUDGET_USD = RUNNER_SPEND_LIMIT_MAX_USD;

export const RUNNER_IDLE_WAIT_SECONDS = 15;

export const RUNNER_AGENTS_AT_ONCE = 6;

export const RUNNER_PROMPT_PLACE = {
  repoDir: "./repo",
  outDir: "./out",
  networkRule: "do not use the network",
  validatedBy: "runner",
  metered: false,
  agentsAtOnce: RUNNER_AGENTS_AT_ONCE,
} as const;
export const RUNNER_JOB_NOT_FOUND = "This scan is not waiting for a report from this runner";
export const RUNNER_PLAN_HOSTED_MESSAGE =
  "This account runs Scans on your own computer only. Connect a Runner on the Runners page, then start the Scan there.";
export const RUNNER_JOB_NOT_CONNECTED = "runner_id: this runner is not connected to the account";
export const RUNNER_JOB_NOT_PICKED_UP =
  "The runner did not pick up this scan in time. Check that the Runner is running and connected on that computer.";
export const RUNNER_JOB_BAD_OPTIONS = "The scan's settings could not be read, so it was not run. Start a new scan.";
export const RUNNER_JOB_UNREADABLE = "The scan's job text could not be read, so it was not run. Start a new scan.";
export const RUNNER_JOB_NOT_TOLD =
  "Elise could not tell the Runner about this scan, so it was not run. Start a new scan.";
export const RUNNER_JOB_NO_REPORT = "the audit finished without writing REPORT.md";
export const RUNNER_JOB_ARCHIVE_REMOVED =
  "The zip this Scan reads was removed before the Runner could download it, so the Scan did not run. Upload the zip again and start a new Scan.";
export const RUNNER_FIX_CHECK_UNSUPPORTED =
  "runner_id: this Runner would run a fix check as a full Scan. Update the Runner on that computer and let it connect, then start the fix check again.";
export const RUNNER_PROVIDER_UNSUPPORTED =
  "runner_id: this Runner cannot read repos on TanStack Source. Update the Runner on that computer and let it connect, then start the Scan again.";
export const RUNNER_DIFF_SCAN_UNSUPPORTED =
  "runner_id: this Runner cannot run a diff Scan of a pull request. Update the Runner on that computer and let it connect, then start the Scan again.";
export const RUNNER_ARCHIVE_UNSUPPORTED =
  "runner_id: this Runner cannot read uploaded zips. Update the Runner on that computer and let it connect, then start the Scan again.";
