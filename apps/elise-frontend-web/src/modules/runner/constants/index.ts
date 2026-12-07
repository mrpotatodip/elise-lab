import { RUNNER_JOB_QUEUE_TIMEOUT_MS } from "@repo/contracts/elise";

// -----
// How often the list asks again while a screen waits for a Runner to change.
// -----
export const RUNNER_POLL_MS = 4_000;

// -----
// How long a Scan waits for a Runner to pick it up before it fails.
// -----
export const RUNNER_QUEUE_TIMEOUT_MINUTES = RUNNER_JOB_QUEUE_TIMEOUT_MS / 60_000;

// -----
// The terminal command that connects a Runner through the browser.
// -----
export const RUNNER_LOGIN_COMMAND = "elise login";

// -----
// The terminal command that gives a coding agent its Elise instructions.
// -----
export const RUNNER_SKILL_INSTALL_COMMAND = "elise skill install";

// -----
// Where a private repository's access comes from, and what to run when it fails.
// -----
export const RUNNER_GIT_LOGIN_HINT =
  "Private repository? Your Runner uses its computer's git login. If it fails, run `elise doctor`.";

// -----
// What the person reads for each state of a Runner. Raw values
// (`waiting`) are never labels.
// -----
export const RUNNER_STATE_COPY = {
  waiting: { label: "Waiting for pairing", variant: "info" },
  expired: { label: "Code expired", variant: "neutral" },
  connected: { label: "Connected", variant: "success" },
  offline: { label: "Not running", variant: "neutral" },
} as const;

// -----
// What the person reads for each CLI access scope.
// -----
export const CLI_ACCESS_SCOPE_COPY = {
  read: "Read only",
  start: "Read and start",
  admin: "Full access",
} as const;

// -----
// A paired Runner that is running asks for work every few seconds. One not
// seen for this long is shown as not running, though it stays paired.
// -----
export const RUNNER_OFFLINE_AFTER_MS = 5 * 60_000;
