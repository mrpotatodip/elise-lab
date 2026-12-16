import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { RunnerJobStateValue } from "@repo/contracts/elise";
import { crossCheckRunnerJobs, scanRepos, tenantProjects, type TCrossCheckRunnerJob } from "@repo/db-elise/schema";
import type { AppDbType, DbConnectType } from "#/lib/db-connection";
import { Conflict, toDbError, type DbError } from "#/lib/effect-query";
import { pgErrorConstraint } from "#/lib/pg-error";
import {
  CROSS_CHECK_ALREADY_RUNNING,
  CROSS_CHECK_ALREADY_RUNNING_CODE,
  CROSS_CHECK_ONE_ACTIVE_INDEX,
} from "#/modules/cross-check/constants";
import type { ClaimedCrossCheckJob, LastCrossCheckRun, ProjectStart } from "#/modules/cross-check/types";

export const projectStartEffect = (
  db: AppDbType,
  tenantId: string,
  projectId: string,
): Effect.Effect<ProjectStart | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [project] = await db
        .select({ name: tenantProjects.name })
        .from(tenantProjects)
        .where(and(eq(tenantProjects.id, projectId), eq(tenantProjects.tenantId, tenantId)));
      if (!project) return null;
      const repos = await db
        .select({
          id: scanRepos.id,
          url: scanRepos.url,
          provider: scanRepos.provider,
          role: scanRepos.projectRole,
        })
        .from(scanRepos)
        .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.projectId, projectId), isNull(scanRepos.removedAt)))
        .orderBy(asc(scanRepos.url));
      return { name: project.name, repos };
    },
    catch: toDbError,
  });

export const insertCrossCheckJobEffect = (
  db: AppDbType,
  job: { id: string; tenantId: string; projectId: string; runnerId: string; payloadJson: string },
): Effect.Effect<void, DbError | Conflict> =>
  Effect.tryPromise({
    try: () => db.insert(crossCheckRunnerJobs).values(job),
    catch: (cause) =>
      pgErrorConstraint(cause) === CROSS_CHECK_ONE_ACTIVE_INDEX
        ? new Conflict({ message: CROSS_CHECK_ALREADY_RUNNING, code: CROSS_CHECK_ALREADY_RUNNING_CODE })
        : toDbError(cause),
  }).pipe(Effect.asVoid);

export const activeCrossCheckJobExistsEffect = (
  db: AppDbType,
  tenantId: string,
  projectId: string,
): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ id: crossCheckRunnerJobs.id })
        .from(crossCheckRunnerJobs)
        .where(
          and(
            eq(crossCheckRunnerJobs.tenantId, tenantId),
            eq(crossCheckRunnerJobs.projectId, projectId),
            inArray(crossCheckRunnerJobs.state, ["queued", "claimed"]),
          ),
        )
        .limit(1),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.length > 0));

export const expireStaleCrossCheckJobsEffect = (
  db: AppDbType,
  tenantId: string,
  projectId: string,
  cutoff: Date,
  reason: string,
  now: Date,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(crossCheckRunnerJobs)
        .set({ state: "failed", finishedAt: now, reason })
        .where(
          and(
            eq(crossCheckRunnerJobs.tenantId, tenantId),
            eq(crossCheckRunnerJobs.projectId, projectId),
            inArray(crossCheckRunnerJobs.state, ["queued", "claimed"]),
            sql`coalesce(${crossCheckRunnerJobs.claimedAt}, ${crossCheckRunnerJobs.createdAt}) < ${cutoff.toISOString()}::timestamptz`,
          ),
        ),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const lastCrossCheckRunsEffect = (
  db: AppDbType,
  tenantId: string,
): Effect.Effect<LastCrossCheckRun[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .selectDistinctOn([crossCheckRunnerJobs.projectId], {
          projectId: crossCheckRunnerJobs.projectId,
          state: crossCheckRunnerJobs.state,
          reason: crossCheckRunnerJobs.reason,
          at: sql<
            Date | string
          >`coalesce(${crossCheckRunnerJobs.finishedAt}, ${crossCheckRunnerJobs.claimedAt}, ${crossCheckRunnerJobs.createdAt})`,
        })
        .from(crossCheckRunnerJobs)
        .where(eq(crossCheckRunnerJobs.tenantId, tenantId))
        .orderBy(crossCheckRunnerJobs.projectId, desc(crossCheckRunnerJobs.createdAt)),
    catch: toDbError,
  });

export const claimCrossCheckJobEffect = (
  db: DbConnectType,
  runnerId: string,
  now: Date,
): Effect.Effect<TCrossCheckRunnerJob | null, DbError> =>
  Effect.tryPromise({
    try: () => {
      const next = db
        .select({ id: crossCheckRunnerJobs.id })
        .from(crossCheckRunnerJobs)
        .where(and(eq(crossCheckRunnerJobs.runnerId, runnerId), eq(crossCheckRunnerJobs.state, "queued")))
        .orderBy(asc(crossCheckRunnerJobs.createdAt))
        .limit(1)
        .for("update", { skipLocked: true });
      return db
        .update(crossCheckRunnerJobs)
        .set({ state: "claimed", claimedAt: now })
        .where(and(eq(crossCheckRunnerJobs.id, next), eq(crossCheckRunnerJobs.state, "queued")))
        .returning();
    },
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row ?? null));

export const finishClaimedCrossCheckJobEffect = (
  db: AppDbType,
  tenantId: string,
  runnerId: string,
  projectId: string,
  jobId: string,
  end: { state: Extract<RunnerJobStateValue, "succeeded" | "failed" | "cancelled">; reason: string | null },
  now: Date,
): Effect.Effect<ClaimedCrossCheckJob | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(crossCheckRunnerJobs)
        .set({ state: end.state, reason: end.reason, finishedAt: now })
        .where(
          and(
            eq(crossCheckRunnerJobs.id, jobId),
            eq(crossCheckRunnerJobs.tenantId, tenantId),
            eq(crossCheckRunnerJobs.runnerId, runnerId),
            eq(crossCheckRunnerJobs.projectId, projectId),
            eq(crossCheckRunnerJobs.state, "claimed"),
          ),
        )
        .returning({ id: crossCheckRunnerJobs.id, payloadJson: crossCheckRunnerJobs.payloadJson }),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row ?? null));

export const failCrossCheckJobEffect = (
  db: DbConnectType,
  jobId: string,
  reason: string,
  now: Date,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(crossCheckRunnerJobs)
        .set({ state: "failed", reason, finishedAt: now })
        .where(and(eq(crossCheckRunnerJobs.id, jobId), eq(crossCheckRunnerJobs.state, "claimed"))),
    catch: toDbError,
  }).pipe(Effect.asVoid);
