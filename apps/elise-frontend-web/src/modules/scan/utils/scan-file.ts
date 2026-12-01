import { retryRead } from "#/lib/engine-timeout";

const MISSING_FILE_MESSAGES = ["File not found", "This file is no longer stored"];

export const isMissingScanFile = (error: Error): boolean => MISSING_FILE_MESSAGES.includes(error.message);

export const retryScanFile = (failureCount: number, error: Error): boolean =>
  !isMissingScanFile(error) && retryRead(failureCount, error);
