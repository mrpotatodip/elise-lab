import { ForbiddenError } from "#/lib/errors";
import { rateLimitByIp } from "#/lib/rate-limit";
import { TEAM_INVITE_INVALID } from "#/modules/team/constants";

export const requireInviteLimit = rateLimitByIp("TEAM_INVITE_LIMITER", () => new ForbiddenError(TEAM_INVITE_INVALID));
