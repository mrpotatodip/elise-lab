export const BILLING_PAST_DUE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export const BILLING_TRIAL_MS = 7 * 24 * 60 * 60 * 1000;
export const BILLING_TRIAL_ENDED_MESSAGE =
  "The 7-day free trial has ended. Subscribe in Settings to run scans. Earlier results stay readable.";

export const BILLING_FREE_SCANS_A_DAY = 5;
export const BILLING_FREE_SCAN_LIMIT_MESSAGE = `Free runs ${BILLING_FREE_SCANS_A_DAY} Scans a day, and today's are used or still running. The count starts again at midnight UTC. Earlier Reports stay open.`;
export const BILLING_FREE_PAUSED_MESSAGE =
  "New Free accounts are paused for now. Subscribe in Settings to run your first Scan.";
export const BILLING_FREE_ALERT_ACCOUNTS = 100;
export const BILLING_FREE_OWNER_ONLY_MESSAGE = "On Free only the account owner starts Scans. Ask the account owner.";
export const BILLING_FREE_PICK_REPO_NOT_FOUND = "Repo not found";
export const BILLING_FREE_PICK_RUNNER_NOT_FOUND = "Runner not found";

export const BILLING_NO_PLAN_MESSAGE = "This account has no active plan. Subscribe in Settings to run scans.";
export const BILLING_PAYMENT_FAILED_MESSAGE =
  "The last payment failed. Update the payment method in Settings to run scans.";
