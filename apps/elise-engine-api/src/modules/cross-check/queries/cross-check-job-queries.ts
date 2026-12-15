import { and, asc, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import type { RunnerJobStateValue } from "@repo/contracts/elise";
import { crossCheckRunnerJobs, scanRepos, tenantProjects, type TCrossCheckRunnerJob } from "@repo/db-elise/schema";
import type { AppDbType, DbConnectType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import type { ProjectStart } from "#/modules/cross-check/types";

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
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({ try: () => db.insert(crossCheckRunnerJobs).values(job), catch: toDbError }).pipe(Effect.asVoid);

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

export const hasClaimedCrossCheckJobEffect = (
  db: AppDbType,
  tenantId: string,
  runnerId: string,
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
            eq(crossCheckRunnerJobs.runnerId, runnerId),
            eq(crossCheckRunnerJobs.projectId, projectId),
            eq(crossCheckRunnerJobs.state, "claimed"),
          ),
        )
        .limit(1),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.length > 0));

export const finishCrossCheckJobsEffect = (
  db: AppDbType,
  tenantId: string,
  runnerId: string,
  projectId: string,
  state: Extract<RunnerJobStateValue, "succeeded" | "failed">,
  now: Date,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(crossCheckRunnerJobs)
        .set({ state, finishedAt: now })
        .where(
          and(
            eq(crossCheckRunnerJobs.tenantId, tenantId),
            eq(crossCheckRunnerJobs.runnerId, runnerId),
            eq(crossCheckRunnerJobs.projectId, projectId),
            eq(crossCheckRunnerJobs.state, "claimed"),
          ),
        ),
    catch: toDbError,
  }).pipe(Effect.asVoid);
