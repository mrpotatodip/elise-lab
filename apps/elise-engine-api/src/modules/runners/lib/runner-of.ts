import type { Context } from "hono";
import type { RunnerIdentity } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { UnauthorizedError } from "#/lib/errors";
import { annotateAccount } from "#/lib/request-tracing";
import { markRunnerSeenSvc } from "#/modules/runners/handlers";
import { bearerTokenOf, hashRunnerToken } from "#/modules/runners/utils";
import type { AppEnv } from "#/types/variables";

export const runnerTokenOf = (c: Context<AppEnv>) => {
  const token = bearerTokenOf(c.req.header("authorization"));
  if (!token) throw new UnauthorizedError();
  return token;
};

export const runnerMailboxesOf = (c: Context<AppEnv>) => (tokenHash: string) =>
  c.get("deps").runnerMailbox(c.env, tokenHash);

export const runnerMailboxFor = async (c: Context<AppEnv>) =>
  runnerMailboxesOf(c)(await hashRunnerToken(runnerTokenOf(c)));

export const runnerOf = async (c: Context<AppEnv>): Promise<RunnerIdentity> => {
  const identity = await c.get("deps").runnerIdentity(c, runnerTokenOf(c));
  if (!identity) throw new UnauthorizedError();
  annotateAccount(identity.accountId);
  await runEffect(markRunnerSeenSvc(await runnerMailboxFor(c), Date.now()));
  return identity;
};
