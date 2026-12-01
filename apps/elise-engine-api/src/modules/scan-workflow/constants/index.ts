import { RUNNER_JOB_QUEUE_TIMEOUT_MS } from "@repo/contracts/elise";

// -----
// Polling
// -----
export const SCAN_WORKFLOW_POLL_SECONDS = 10;
export const SCAN_WORKFLOW_HEARTBEAT_EVERY_POLLS = 60 / SCAN_WORKFLOW_POLL_SECONDS;

// -----
// Time limits
// -----
export const SCAN_WORKFLOW_FULL_MAX_POLLS = 540;
export const SCAN_WORKFLOW_RUNNER_CLONE_AND_VALIDATE_MINUTES = 20;
export const SCAN_WORKFLOW_RUNNER_MAX_POLLS = Math.ceil(
  (SCAN_WORKFLOW_FULL_MAX_POLLS * SCAN_WORKFLOW_POLL_SECONDS * 1000 +
    RUNNER_JOB_QUEUE_TIMEOUT_MS +
    SCAN_WORKFLOW_RUNNER_CLONE_AND_VALIDATE_MINUTES * 60 * 1000) /
    (SCAN_WORKFLOW_POLL_SECONDS * 1000),
);
export const SCAN_WORKFLOW_FULL_PHASE_MINUTES = { recon: 10, hunt: 45, check: 25, report: 10 } as const;

// -----
// Steps
// -----
const RECORD_RETRY = { limit: 3, delay: "5 seconds", backoff: "exponential" } as const;
const RETRY_ONCE = { limit: 1, delay: "10 seconds" } as const;
export const SCAN_WORKFLOW_POLL_STEP = {
  retries: { limit: 2, delay: "5 seconds", backoff: "exponential" },
  timeout: "1 minute",
} as const;
export const SCAN_WORKFLOW_STEPS = {
  prepare: { retries: RETRY_ONCE, timeout: "10 minutes" },
  launch: { retries: RETRY_ONCE, timeout: "5 minutes" },
  handover: { retries: RETRY_ONCE, timeout: "2 minutes" },
  record: { retries: RECORD_RETRY, timeout: "2 minutes" },
  signals: { retries: { limit: 0, delay: "1 second" }, timeout: "2 minutes" },
  save: { retries: RETRY_ONCE, timeout: "10 minutes" },
  quick: { retries: RECORD_RETRY, timeout: "2 minutes" },
} as const;
