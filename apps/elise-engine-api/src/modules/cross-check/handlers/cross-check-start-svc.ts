import { Effect } from "effect";
import {
  CROSS_CHECK_DEFAULT_BUDGET_USD,
  CROSS_CHECK_JOB_FINDINGS_PER_REPO,
  CROSS_CHECK_MIN_REPOS,
  type CrossCheckJob,
  type CrossCheckJobRepo,
  type CrossCheckStarted,
  type StartCrossCheckBody,
} from "@repo/contracts/elise";
import type { TenantDbType } from "#/lib/db-connection";
import {
  Conflict,
  Forbidden,
  Invalid,
  NotFound,
  RateLimited,
  toDbError,
  toExternalError,
  type DbError,
  type ExternalError,
} from "#/lib/effect-query";
import { actorPartyOf, insertAuditEntry } from "#/modules/audit-trail";
import { effectivePlanOf, scanBlockOf } from "#/modules/billing";
import {
  CROSS_CHECK_ALREADY_RUNNING,
  CROSS_CHECK_ALREADY_RUNNING_CODE,
  CROSS_CHECK_FORBIDDEN,
  CROSS_CHECK_JOB_EXPIRED,
  CROSS_CHECK_JOB_NEEDS_TWO_REPOS,
  CROSS_CHECK_JOB_WINDOW_MS,
  CROSS_CHECK_NEEDS_TWO_REPOS_CODE,
  CROSS_CHECK_PROJECT_NOT_FOUND,
  CROSS_CHECK_RUNNER_NOT_CONNECTED,
  CROSS_CHECK_RUNNER_NOT_CONNECTED_CODE,
  CROSS_CHECK_RUNNER_TOO_OLD,
  CROSS_CHECK_RUNNER_TOO_OLD_CODE,
} from "#/modules/cross-check/constants";
import {
  activeCrossCheckJobExistsEffect,
  expireStaleCrossCheckJobsEffect,
  insertCrossCheckJobEffect,
  openFindingsOfRepoEffect,
  projectStartEffect,
} from "#/modules/cross-check/queries";
import { requireFreeStarterEffect } from "#/modules/scans/handlers";
import { sealerEffect } from "#/modules/sealed-data";
import type { AppDeps, Bindings } from "#/types/variables";

export const startCrossCheckSvc = (
  env: Pick<Bindings, "FREE_PLAN" | "MODEL" | "EFFORT" | "DATA_MASTER_KEY">,
  db: TenantDbType,
  deps: Pick<AppDeps, "monthSpend" | "connectedRunnerSources">,
  accountId: string,
  userId: string,
  projectId: string,
  body: StartCrossCheckBody,
  now: Date,
): Effect.Effect<
  CrossCheckStarted,
  NotFound | Invalid | Forbidden | Conflict | RateLimited | DbError | ExternalError
> =>
  Effect.gen(function* () {
    const project = yield* projectStartEffect(db, accountId, projectId);
    if (project === null) return yield* new NotFound({ message: CROSS_CHECK_PROJECT_NOT_FOUND });
    if (project.repos.length < CROSS_CHECK_MIN_REPOS)
      return yield* new Invalid({ message: CROSS_CHECK_JOB_NEEDS_TWO_REPOS, code: CROSS_CHECK_NEEDS_TWO_REPOS_CODE });

    yield* expireStaleCrossCheckJobsEffect(
      db,
      accountId,
      projectId,
      new Date(now.getTime() - CROSS_CHECK_JOB_WINDOW_MS),
      CROSS_CHECK_JOB_EXPIRED,
      now,
    );
    if (yield* activeCrossCheckJobExistsEffect(db, accountId, projectId))
      return yield* new Conflict({ message: CROSS_CHECK_ALREADY_RUNNING, code: CROSS_CHECK_ALREADY_RUNNING_CODE });

    const spend = yield* deps.monthSpend(db, accountId);
    yield* requireFreeStarterEffect(env, db, spend, accountId, userId);
    const { onFree, plan } = effectivePlanOf(env, spend.plan);
    const block = onFree ? null : scanBlockOf(plan, true, now);
    if (block) return yield* new RateLimited(block);

    const sources = yield* deps.connectedRunnerSources(db, accountId, body.runner_id, userId);
    if (sources === null)
      return yield* new Invalid({
        message: CROSS_CHECK_RUNNER_NOT_CONNECTED,
        code: CROSS_CHECK_RUNNER_NOT_CONNECTED_CODE,
      });
    if (!sources.includes("cross_check"))
      return yield* new Invalid({ message: CROSS_CHECK_RUNNER_TOO_OLD, code: CROSS_CHECK_RUNNER_TOO_OLD_CODE });

    const actorPartyId = yield* Effect.tryPromise({ try: () => actorPartyOf(db, userId), catch: toDbError });
    if (actorPartyId === null) return yield* new Forbidden({ message: CROSS_CHECK_FORBIDDEN });

    const sealer = yield* sealerEffect(db, env.DATA_MASTER_KEY, accountId);
    const repos: CrossCheckJobRepo[] = [];
    for (const repo of project.repos) {
      const found = yield* openFindingsOfRepoEffect(
        db,
        accountId,
        repo.id,
        CROSS_CHECK_JOB_FINDINGS_PER_REPO,
        sealer.open,
      );
      repos.push({
        repoId: repo.id,
        repo: repo.url,
        provider: repo.provider,
        role: repo.role,
        truncated: found.truncated,
        findings: found.findings,
      });
    }

    const jobId = `cc_${crypto.randomUUID()}`;
    const job: CrossCheckJob = {
      kind: "cross_check",
      jobId,
      projectId,
      projectName: project.name,
      repos,
      model: env.MODEL,
      effort: env.EFFORT,
      maxBudgetUsd: body.max_budget_usd ?? CROSS_CHECK_DEFAULT_BUDGET_USD,
    };
    const payloadJson = yield* Effect.tryPromise({
      try: () => sealer.text(JSON.stringify(job)),
      catch: toExternalError,
    });
    yield* insertCrossCheckJobEffect(db, {
      id: jobId,
      tenantId: accountId,
      projectId,
      runnerId: body.runner_id,
      payloadJson,
    });
    yield* Effect.tryPromise({
      try: () =>
        insertAuditEntry(db, {
          actorPartyId,
          action: "cross_check.started",
          subjectId: projectId,
          tenantId: accountId,
          after: { projectId },
        }),
      catch: toDbError,
    });
    return { jobId, projectId, repos: repos.length };
  });
