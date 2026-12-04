import { environmentManager } from "@tanstack/react-query";
import { canRetryFailure, EngineFailure } from "#/lib/engine-failure";

export const READ_TIMEOUT_MESSAGE = "Elise did not answer in time. Try again.";
export const WRITE_TIMEOUT_MESSAGE =
  "Elise did not answer in time. Your change may still have happened. Reload the page before you try again.";

const READ_RETRIES = 3;

export const isTimeout = (error: Error): boolean =>
  error instanceof EngineFailure
    ? error.kind === "EngineTimeout"
    : error.message === READ_TIMEOUT_MESSAGE || error.message === WRITE_TIMEOUT_MESSAGE;

export const writeProblem = (intro: string, error: Error): string =>
  isTimeout(error) ? error.message : `${intro} ${error.message}`;

export const retryRead = (failureCount: number, error: Error): boolean => {
  if (environmentManager.isServer() || failureCount >= READ_RETRIES) return false;
  if (error instanceof EngineFailure) return canRetryFailure(error);
  return !isTimeout(error);
};
