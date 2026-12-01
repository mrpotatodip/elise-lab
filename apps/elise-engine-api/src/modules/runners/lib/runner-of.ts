import type { Context } from "hono";
import type { RunnerIdentity } from "@repo/contracts/elise";
import { UnauthorizedError } from "#/lib/errors";
import { bearerTokenOf } from "#/modules/runners/utils";
import type { AppEnv } from "#/types/variables";

export const runnerOf = async (c: Context<AppEnv>): Promise<RunnerIdentity> => {
  const token = bearerTokenOf(c.req.header("authorization"));
  if (!token) throw new UnauthorizedError();
  const identity = await c.get("deps").runnerIdentity(c, token);
  if (!identity) throw new UnauthorizedError();
  return identity;
};
