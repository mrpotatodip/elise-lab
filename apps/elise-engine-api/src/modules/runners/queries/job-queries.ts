import { and, asc, eq, inArray, isNotNull, isNull, notExists, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { RunnerJobSourceValue } from "@repo/contracts/elise";
import {
  authUser,
  scanArchiveLinks,
  scanRepos,
  scanRunnerJobs,
  scans,
  tenantRunners,
  type TScanRunnerJob,
} from "@repo/db-elise";
import type { AppDbType, DbConnectType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { SOURCE_PROVIDER_IDS, sourceProviderOf } from "#/providers/registry";
import type { JobReport, NewRunnerJob } from "#/modules/runners/types";

export const insertRunnerJobEffect = (db: DbConnectType, job: NewRunnerJob): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db.execute(sql`
        insert into scan_runner_jobs (scan_id, tenant_id, runner_id, repo_url, ref, prompt, options_json, priors_json, resumes_scan_id)
        select ${job.scanId}, ${job.tenantId}::uuid, ${job.runnerId}::uuid, ${job.repoUrl}, ${job.ref}, ${job.prompt}, ${job.optionsJson}, ${job.priorsJson}, ${job.resumesScanId}
        from scans
        where id = ${job.scanId} and status <> 'stopped'
        on conflict do nothing
      `),
    catch: toDbError,
  }).pipe(Effect.asVoid);

const EARLIER_SCANS_MAX = 50;

export const earlierScanIdsEffect = (
  db: DbConnectType,
  tenantId: string,
  resumesScanId: string,
): Effect.Effect<string[], DbError> =>
  Effect.tryPromise({
    try: async () => {
      const found: string[] = [];
      let next: string | null = resumesScanId;
      while (next !== null && !found.includes(next) && found.length < EARLIER_SCANS_MAX) {
        found.push(next);
        const [row] = await db
          .select({ resumes: scans.resumesScanId })
          .from(scans)
          .where(and(eq(scans.tenantId, tenantId), eq(scans.id, next)));
        next = row?.resumes ?? null;
      }
      return found;
    },
    catch: toDbError,
  });

export const claimRunnerJobEffect = (
  db: DbConnectType,
  runnerId: string,
  now: Date,
  { sources = [], onlyScanId }: { sources?: readonly RunnerJobSourceValue[]; onlyScanId?: string } = {},
): Effect.Effect<TScanRunnerJob | null, DbError> =>
  Effect.tryPromise({
    try: () => {
      const heldBack = SOURCE_PROVIDER_IDS.filter((id) => {
        const needed = sourceProviderOf(id).runnerSource;
        return needed !== undefined && !sources.includes(needed);
      });
      const readableRepo =
        heldBack.length === 0
          ? undefined
          : notExists(
              db
                .select({ id: scans.id })
                .from(scans)
                .innerJoin(scanRepos, eq(scanRepos.id, scans.repoId))
                .where(and(eq(scans.id, scanRunnerJobs.scanId), inArray(scanRepos.provider, heldBack))),
            );
      const readable = sources.includes("archive")
        ? undefined
        : notExists(
            db
              .select({ scanId: scanArchiveLinks.scanId })
              .from(scanArchiveLinks)
              .where(eq(scanArchiveLinks.scanId, scanRunnerJobs.scanId)),
          );
      const diffReadable = sources.includes("diff_scan")
        ? undefined
        : notExists(
            db
              .select({ id: scans.id })
              .from(scans)
              .where(and(eq(scans.id, scanRunnerJobs.scanId), eq(scans.kind, "diff"))),
          );
      const stillWanted = notExists(
        db
          .select({ id: scans.id })
          .from(scans)
          .where(and(eq(scans.id, scanRunnerJobs.scanId), eq(scans.status, "stopped"))),
      );
      const asked = onlyScanId === undefined ? undefined : eq(scanRunnerJobs.scanId, onlyScanId);
      const next = db
        .select({ scanId: scanRunnerJobs.scanId })
        .from(scanRunnerJobs)
        .where(
          and(
            eq(scanRunnerJobs.runnerId, runnerId),
            eq(scanRunnerJobs.state, "queued"),
            asked,
            readable,
            readableRepo,
            diffReadable,
            stillWanted,
          ),
        )
        .orderBy(asc(scanRunnerJobs.createdAt))
        .limit(1)
        .for("update", { skipLocked: true });
      return db
        .update(scanRunnerJobs)
        .set({ state: "claimed", claimedAt: now })
        .where(and(eq(scanRunnerJobs.scanId, next), eq(scanRunnerJobs.state, "queued")))
        .returning();
    },
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row ?? null));

export const releaseRunnerJobEffect = (db: DbConnectType, scanId: string): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(scanRunnerJobs)
        .set({ state: "queued", claimedAt: null })
        .where(and(eq(scanRunnerJobs.scanId, scanId), eq(scanRunnerJobs.state, "claimed"))),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const failQueuedRunnerJobEffect = (
  db: DbConnectType,
  scanId: string,
  error: string,
  now: Date,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(scanRunnerJobs)
        .set({ state: "failed", error, finishedAt: now })
        .where(and(eq(scanRunnerJobs.scanId, scanId), eq(scanRunnerJobs.state, "queued"))),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const reportRunnerJobEffect = (db: DbConnectType, report: JobReport): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(scanRunnerJobs)
        .set({
          state: report.state,
          error: report.error,
          commitSha: report.commitSha,
          branch: report.branch,
          usageJson: report.usageJson,
          filesJson: report.filesJson,
          finishedAt: report.now,
        })
        .where(
          and(
            eq(scanRunnerJobs.scanId, report.scanId),
            eq(scanRunnerJobs.runnerId, report.runnerId),
            eq(scanRunnerJobs.state, "claimed"),
          ),
        )
        .returning({ scanId: scanRunnerJobs.scanId }),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.length > 0));

export const saveRunnerJobOptionsEffect = (
  db: DbConnectType,
  scanId: string,
  optionsJson: string,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.update(scanRunnerJobs).set({ optionsJson }).where(eq(scanRunnerJobs.scanId, scanId)),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const saveScanModelEffect = (
  db: DbConnectType,
  tenantId: string,
  scanId: string,
  model: string,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(scans)
        .set({ model })
        .where(and(eq(scans.tenantId, tenantId), eq(scans.id, scanId))),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const markVerifyOnlyEffect = (
  db: DbConnectType,
  tenantId: string,
  scanId: string,
  verifiesFixes: boolean,
): Effect.Effect<boolean | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(scans)
        .set({ verifyOnly: verifiesFixes })
        .where(and(eq(scans.tenantId, tenantId), eq(scans.id, scanId), isNotNull(scans.fixCheckOf)))
        .returning({ verifyOnly: scans.verifyOnly }),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row?.verifyOnly ?? null));

export const readRunnerJobEffect = (db: DbConnectType, scanId: string): Effect.Effect<TScanRunnerJob | null, DbError> =>
  Effect.tryPromise({
    try: () => db.select().from(scanRunnerJobs).where(eq(scanRunnerJobs.scanId, scanId)),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row ?? null));

export const cancelRunnerJobEffect = (db: DbConnectType, scanId: string, now: Date): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(scanRunnerJobs)
        .set({ state: "cancelled", finishedAt: now })
        .where(and(eq(scanRunnerJobs.scanId, scanId), inArray(scanRunnerJobs.state, ["queued", "claimed"]))),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const recordRunnerSourcesEffect = (
  db: DbConnectType,
  runnerId: string,
  sources: RunnerJobSourceValue[],
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(tenantRunners)
        .set({ jobSources: sources })
        .where(
          and(
            eq(tenantRunners.id, runnerId),
            sql`${tenantRunners.jobSources} is distinct from array[${sql.join(
              sources.map((source) => sql`${source}`),
              sql`, `,
            )}]::text[]`,
          ),
        ),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const findOwnedConnectedRunnerEffect = (
  db: AppDbType,
  tenantId: string,
  runnerId: string,
  ownerUserId?: string,
): Effect.Effect<string[] | null, DbError> =>
  ownerUserId === undefined
    ? Effect.succeed(null)
    : Effect.tryPromise({
        try: () =>
          db
            .select({ jobSources: tenantRunners.jobSources })
            .from(tenantRunners)
            .innerJoin(authUser, and(eq(authUser.partyId, tenantRunners.createdBy), eq(authUser.id, ownerUserId)))
            .where(
              and(
                eq(tenantRunners.id, runnerId),
                eq(tenantRunners.tenantId, tenantId),
                isNotNull(tenantRunners.tokenHash),
                isNull(tenantRunners.revokedAt),
              ),
            ),
        catch: toDbError,
      }).pipe(Effect.map(([row]) => row?.jobSources ?? null));
