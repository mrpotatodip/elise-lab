import { CROSS_CHECK_REFUSAL_CODE_VALUES, FREE_START_CODES } from "@repo/contracts/elise";
import { EngineFailure, isForbidden, isRefusedWithCode } from "#/lib/engine-failure";
import {
  REPO_CROSS_CHECK_FORBIDDEN,
  REPO_CROSS_CHECK_NOT_FOUND,
  REPO_CROSS_CHECK_OWNER_ONLY,
  REPO_CROSS_CHECK_REFUSALS,
} from "../constants/repo-cross-check-copy";

const NOT_FOUND = 404;

export const crossCheckRefusal = (error: Error): string => {
  if (!(error instanceof EngineFailure)) return error.message;
  const code = CROSS_CHECK_REFUSAL_CODE_VALUES.find((known) => known === error.code);
  if (code) return REPO_CROSS_CHECK_REFUSALS[code];
  if (error.kind === "EngineRefused" && error.status === NOT_FOUND) return REPO_CROSS_CHECK_NOT_FOUND;
  if (isRefusedWithCode(error, FREE_START_CODES.ownerOnly)) return REPO_CROSS_CHECK_OWNER_ONLY;
  if (isForbidden(error)) return REPO_CROSS_CHECK_FORBIDDEN;
  return error.message;
};
