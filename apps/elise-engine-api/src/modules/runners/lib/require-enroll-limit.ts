import { ForbiddenError } from "#/lib/errors";
import { rateLimitByIp, rateLimitTotal } from "#/lib/rate-limit";
import { RUNNER_PAIRING_INVALID } from "#/modules/runners/constants";

const refuse = () => new ForbiddenError(RUNNER_PAIRING_INVALID);

export const requireEnrollLimit = rateLimitByIp("RUNNER_ENROLL_LIMITER", refuse);
export const requireEnrollTotalLimit = rateLimitTotal("RUNNER_ENROLL_TOTAL_LIMITER", refuse);
