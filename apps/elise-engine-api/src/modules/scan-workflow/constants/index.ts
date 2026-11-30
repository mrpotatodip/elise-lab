import { RUNNER_JOB_QUEUE_TIMEOUT_MS } from "@repo/contracts/elise";

// -----
// Polling
// -----
export const SCAN_WORKFLOW_POLL_SECONDS = 10;
// -----
// The heartbeat goes with every sixth poll, so at most once a minute.
// A poll's number decides it, never the clock, so a replay sends the
// same ones.
// -----
export const SCAN_WORKFLOW_HEARTBEAT_EVERY_POLLS = 60 / SCAN_WORKFLOW_POLL_SECONDS;

// -----
// The time limits. The whole audit may take 90 minutes. Each Phase has a slot of its own, so a slow
// Phase cannot use the time of the Phases after it; the slots add up to
// the total. Provisional until a measurement of real full Scans.
// -----
export const SCAN_WORKFLOW_FULL_MAX_POLLS = 540;
// -----
// A Scan on a Runner waits longer: the Runner app's 90 minutes of
// Phases, plus up to RUNNER_JOB_QUEUE_TIMEOUT_MS before the app claims
// the job, plus 20 minutes for the clone (5), the validators (about 4
// over two rounds) and the repair run (5), which the 90 minutes leave
// out: the app can use about 14 of them, and the rest is a cushion: 120
// minutes in all. The heartbeat keeps the Scan live while it waits.
// Only the Runner path reads it.
// -----
export const SCAN_WORKFLOW_RUNNER_CLONE_AND_VALIDATE_MINUTES = 20;
export const SCAN_WORKFLOW_RUNNER_MAX_POLLS = Math.ceil(
  (SCAN_WORKFLOW_FULL_MAX_POLLS * SCAN_WORKFLOW_POLL_SECONDS * 1000 +
    RUNNER_JOB_QUEUE_TIMEOUT_MS +
    SCAN_WORKFLOW_RUNNER_CLONE_AND_VALIDATE_MINUTES * 60 * 1000) /
    (SCAN_WORKFLOW_POLL_SECONDS * 1000),
);
export const SCAN_WORKFLOW_FULL_PHASE_MINUTES = { recon: 10, hunt: 45, check: 25, report: 10 } as const;

// -----
// Steps. Every step a Scan runs before it ends, other than a poll, takes
// its config from here: such a step sends no heartbeat, so its worst
// run, every attempt to its timeout, must stay inside
// SCANS_STALL_WINDOW_MS (the limits test checks each one). A step left
// on the Workflow's default (5 retries of 10 minutes) could run an hour.
// A poll takes SCAN_WORKFLOW_POLL_STEP: a poll that sends the heartbeat
// and then runs to its worst, followed by the polls up to the next
// heartbeat, each also at its worst, must end inside the window too.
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
