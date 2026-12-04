import type { Context } from "hono";
import type { RunnerIdentity } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { UnauthorizedError } from "#/lib/errors";
import { markRunnerSeenSvc } from "#/modules/runners/handlers";
import { bearerTokenOf, hashRunnerToken } from "#/modules/runners/utils";
import type { AppEnv } from "#/types/variables";

export const runnerOf = async (c: Context<AppEnv>): Promise<RunnerIdentity> => {
  const token = bearerTokenOf(c.req.header("authorization"));
  if (!token) throw new UnauthorizedError();
  const deps = c.get("deps");
  const identity = await deps.runnerIdentity(c, token);
  if (!identity) throw new UnauthorizedError();
  const mailbox = deps.runnerMailbox(c.env, await hashRunnerToken(token));
  await runEffect(markRunnerSeenSvc(mailbox, Date.now()));
  return identity;
};
