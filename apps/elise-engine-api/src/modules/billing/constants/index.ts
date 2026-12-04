export const BILLING_PAST_DUE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export const BILLING_TRIAL_MS = 7 * 24 * 60 * 60 * 1000;
export const BILLING_TRIAL_ENDED_MESSAGE =
  "The 7-day free trial has ended. Subscribe in Settings to run scans. Earlier results stay readable.";

export const BILLING_FREE_SCANS_A_MONTH = 3;
export const BILLING_FREE_STARTS_A_DAY = 10;
export const BILLING_FREE_SCAN_LIMIT_MESSAGE = `Free runs ${BILLING_FREE_SCANS_A_MONTH} Scans a month, and this month's are used or still running. The count starts again on the 1st (UTC). Earlier Reports stay open.`;
export const BILLING_FREE_DAILY_START_LIMIT_MESSAGE = `Free takes ${BILLING_FREE_STARTS_A_DAY} Scan starts a day, and this account has used today's. Try again after midnight UTC.`;
export const BILLING_FREE_PAUSED_MESSAGE =
  "New Free accounts are paused for now. Subscribe in Settings to run your first Scan.";
export const BILLING_FREE_ALERT_ACCOUNTS = 100;

export const BILLING_NO_PLAN_MESSAGE = "This account has no active plan. Subscribe in Settings to run scans.";
export const BILLING_PAYMENT_FAILED_MESSAGE =
  "The last payment failed. Update the payment method in Settings to run scans.";
