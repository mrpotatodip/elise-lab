import { ForbiddenError } from "#/lib/errors";
import { rateLimitByIp, rateLimitTotal } from "#/lib/rate-limit";
import { RUNNER_LOGIN_LIMITED } from "#/modules/runners/constants";

const refuse = () => new ForbiddenError(RUNNER_LOGIN_LIMITED);

export const requireLoginStartLimit = rateLimitByIp("RUNNER_LOGIN_START_LIMITER", refuse);
export const requireLoginStartTotalLimit = rateLimitTotal("RUNNER_LOGIN_START_TOTAL_LIMITER", refuse);
