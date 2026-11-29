export const READ_TIMEOUT_MESSAGE = "Elise did not answer in time. Try again.";
export const WRITE_TIMEOUT_MESSAGE =
  "Elise did not answer in time. Your change may still have happened. Reload the page before you try again.";

const READ_RETRIES = 3;

export const isTimeout = (error: Error): boolean =>
  error.message === READ_TIMEOUT_MESSAGE || error.message === WRITE_TIMEOUT_MESSAGE;

export const writeProblem = (intro: string, error: Error): string =>
  isTimeout(error) ? error.message : `${intro} ${error.message}`;

export const retryRead = (failureCount: number, error: Error): boolean =>
  !isTimeout(error) && failureCount < READ_RETRIES;
