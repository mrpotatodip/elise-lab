import { EngineFailure, isRefusedWith } from "#/lib/engine-failure";
import { retryRead } from "#/lib/engine-timeout";

export const isMissingScanFile = (error: Error): boolean => error instanceof EngineFailure && isRefusedWith(error, 404);

export const retryScanFile = (failureCount: number, error: Error): boolean =>
  !isMissingScanFile(error) && retryRead(failureCount, error);
