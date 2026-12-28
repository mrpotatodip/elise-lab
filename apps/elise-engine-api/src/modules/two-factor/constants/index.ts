import { TWO_FACTOR_LOCK_MINUTES } from "@repo/contracts/elise";

export const TWO_FACTOR_MAX_FAILURES = 5;
export const TWO_FACTOR_LOCK_MS = TWO_FACTOR_LOCK_MINUTES * 60 * 1000;
export const TWO_FACTOR_LOCKED = "Too many wrong codes. Try again later.";
export const TWO_FACTOR_CODE_REQUIRED = "A code is required";
export const TWO_FACTOR_CODE_WRONG = "Invalid code";
export const TWO_FACTOR_NOT_ON = "Two-factor is not on";
