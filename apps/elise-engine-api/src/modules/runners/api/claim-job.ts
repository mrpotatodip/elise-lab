import { Hono, type Context } from "hono";
import { RUNNER_IDLE_WAIT_HEADER, RunnerClaimBodySchema, type RunnerJobSourceValue } from "@repo/contracts/elise";
import { runEffect } from "#/lib/effect-query";
import { zValidator } from "#/lib/zod-validator";
import { r2TextStore } from "#/modules/previous-map";
import { RUNNER_IDLE_WAIT_SECONDS } from "#/modules/runners/constants";
import { claimJobSvc, markRunnerSeenSvc, noteReadSvc, waitingNoteSvc } from "#/modules/runners/handlers";
import { runnerMailboxFor, runnerOf } from "#/modules/runners/lib";
import { claimJobDoc } from "#/modules/runners/openapi";
import type { RunnerMailbox } from "#/modules/runners/types";
import { claimSourcesOf } from "#/modules/runners/utils";
import type { AppEnv } from "#/types/variables";

const claimNoted = async (
  c: Context<AppEnv>,
  mailbox: RunnerMailbox,
  note: number,
  sources: RunnerJobSourceValue[],
) => {
  const runner = await runnerOf(c);
  const db = c.get("deps").runnerDb(c.env);
  const job = await runEffect(
    claimJobSvc(db, mailbox, runner.runnerId, sources, r2TextStore(c.env.REPORTS), c.env.DATA_MASTER_KEY),
  );
  if (job === null) await runEffect(noteReadSvc(mailbox, note, sources));
  return job;
};

const claimNothing = async (mailbox: RunnerMailbox) => {
  await runEffect(markRunnerSeenSvc(mailbox, Date.now()));
  return null;
};

const app = new Hono<AppEnv>();

app.post("/claim", claimJobDoc, zValidator("json", RunnerClaimBodySchema), async (c) => {
  const mailbox = await runnerMailboxFor(c);
  const sources = claimSourcesOf(c.req.valid("json").sources);
  const note = await runEffect(waitingNoteSvc(mailbox, sources));
  const data = note === null ? await claimNothing(mailbox) : await claimNoted(c, mailbox, note, sources);
  if (data === null) c.header(RUNNER_IDLE_WAIT_HEADER, String(RUNNER_IDLE_WAIT_SECONDS));
  return c.json({ data, error: null });
});

export default app;
