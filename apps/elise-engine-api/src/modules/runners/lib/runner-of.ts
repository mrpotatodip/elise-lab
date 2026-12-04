import type { Context } from "hono";
import type { RunnerIdentity } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { UnauthorizedError } from "#/lib/errors";
import { markRunnerSeenSvc } from "#/modules/runners/handlers";
import { bearerTokenOf, hashRunnerToken } from "#/modules/runners/utils";
import type { AppEnv } from "#/types/variables";

const runnerTokenOf = (c: Context<AppEnv>) => {
  const token = bearerTokenOf(c.req.header("authorization"));
  if (!token) throw new UnauthorizedError();
  return token;
};

export const runnerMailboxFor = async (c: Context<AppEnv>) =>
  c.get("deps").runnerMailbox(c.env, await hashRunnerToken(runnerTokenOf(c)));

export const runnerOf = async (c: Context<AppEnv>): Promise<RunnerIdentity> => {
  const identity = await c.get("deps").runnerIdentity(c, runnerTokenOf(c));
  if (!identity) throw new UnauthorizedError();
  await runEffect(markRunnerSeenSvc(await runnerMailboxFor(c), Date.now()));
  return identity;
};
