import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { ScanUsage } from "@repo/contracts/elise";
import {
  authUser,
  partyPersons,
  scanFiles,
  scanFindings,
  scanRepos,
  scanRunnerJobs,
  scans,
  tenantCreditLedger,
  tenantRunners,
} from "@repo/db-elise/schema";
import { SCANS_RESUME_ALREADY_RESUMED_MESSAGE, SCAN_SERVABLE_FILES } from "#/constants";
import type { AppDbType, AppTxDbType, DbConnectType, TenantDbType } from "#/lib/db-connection";
import { Conflict, NotFound, toDbError, toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import { log } from "#/lib/log";
import { scanArchivesEffect } from "#/modules/archives/queries";
import { actorPartyOf, insertAuditEntry } from "#/modules/audit-trail";
import { freeUseEffect, lockFreePlacesEffect } from "#/modules/billing";
import { findRunnerTokenHashEffect } from "#/modules/runners/queries";
import { PG_UNIQUE_VIOLATION, pgErrorCode, pgErrorConstraint } from "#/lib/pg-error";
import type { ScanParams, ScanStatus } from "#/schemas";
import { CANNOT_READ, sealerEffect, unsealerEffect, type Unsealer } from "#/modules/sealed-data";
import type { ScanPage, ScanPatch, ScanReads, ScanRepo, ScanStart } from "#/modules/scan-ledger/types";
import {
  displayRepoUrlOf,
  personNameOf,
  recordedModelOf,
  repoIdentityOf,
  sameRepoIdentity,
  scanRowToStatus,
  summaryOf,
} from "#/modules/scan-ledger/utils";
import { requireRepoPlace, restoreRemovedRepo } from "./repo-place-queries";
import { fixCheckSourceEffect } from "./fix-check-queries";
import { openProblemsEffect } from "#/modules/decided-problems";
import { resumeSourceEffect } from "./resume-queries";
import { endedScanStateSql, liveScanStateSql, liveScansSql, stalledScansSql } from "#/modules/scan-lifecycle";

type ScanRow = typeof scans.$inferSelect;

const ACTIVE_SCAN_CONFLICT = "This repo already has an active scan";
export const SCAN_ALREADY_ENDED = "This Scan already ended";
export const SEAL_FAILED_ERROR = "the scan failed and its error could not be stored";

const runnersOf = (db: AppDbType, ids: string[]) =>
  Effect.tryPromise({
    try: () =>
      db
        .select({
          scanId: scanRunnerJobs.scanId,
          id: tenantRunners.id,
          name: tenantRunners.name,
          ownerFirstName: partyPersons.firstName,
          ownerLastName: partyPersons.lastName,
          optionsJson: scanRunnerJobs.optionsJson,
        })
        .from(scanRunnerJobs)
        .leftJoin(tenantRunners, eq(tenantRunners.id, scanRunnerJobs.runnerId))
        .leftJoin(partyPersons, eq(partyPersons.partyId, tenantRunners.createdBy))
        .where(inArray(scanRunnerJobs.scanId, ids)),
    catch: toDbError,
  });

const startersOf = (db: AppDbType, rows: ScanRow[]): Effect.Effect<Map<string, string | null>, DbError> => {
  const ids = [...new Set(rows.flatMap((row) => (row.startedBy === null ? [] : [row.startedBy])))];
  return ids.length === 0
    ? Effect.succeed(new Map())
    : Effect.tryPromise({
        try: () =>
          db
            .select({ id: partyPersons.partyId, firstName: partyPersons.firstName, lastName: partyPersons.lastName })
            .from(partyPersons)
            .where(inArray(partyPersons.partyId, ids)),
        catch: toDbError,
      }).pipe(
        Effect.map((people) => new Map(people.map((p) => [p.id, personNameOf(p.firstName, p.lastName)] as const))),
      );
};

type RunnerJob = {
  scanId: string;
  id: string | null;
  name: string | null;
  ownerFirstName: string | null;
  ownerLastName: string | null;
  optionsJson: string;
};

const openStatusText = (
  unsealer: Unsealer,
  rows: ScanRow[],
  jobs: RunnerJob[],
): Effect.Effect<{ rows: ScanRow[]; jobs: RunnerJob[] }> =>
  Effect.promise(async () => ({
    rows: await Promise.all(rows.map(async (row) => ({ ...row, error: await unsealer.textOrNull(row.error) }))),
    jobs: await Promise.all(
      jobs.map(async (job) => {
        const optionsJson = await unsealer.text(job.optionsJson);
        return { ...job, optionsJson: optionsJson === CANNOT_READ ? "{}" : optionsJson };
      }),
    ),
  }));

const runnerOfJob = (job: RunnerJob | undefined) =>
  job?.id != null && job.name !== null
    ? {
        id: job.id,
        name: job.name,
        ownerName: personNameOf(job.ownerFirstName, job.ownerLastName),
      }
    : null;

export const activeScansEffect = (
  db: AppDbType,
  accountId: string,
  nowMs: number,
  masterKey?: string,
): Effect.Effect<ScanStatus[], DbError> =>
  Effect.gen(function* () {
    const unsealer = yield* unsealerEffect(db, masterKey, accountId);
    const found = yield* Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(scans)
          .where(and(eq(scans.tenantId, accountId), liveScansSql(nowMs))),
      catch: toDbError,
    });
    const foundJobs =
      found.length === 0
        ? []
        : yield* runnersOf(
            db,
            found.map((row) => row.id),
          );
    const { rows, jobs: runners } = yield* openStatusText(unsealer, found, foundJobs);
    const starters = yield* startersOf(db, found);
    return rows.map((row) => {
      const job = runners.find((runner) => runner.scanId === row.id);
      return scanRowToStatus(
        row,
        [],
        null,
        runnerOfJob(job),
        null,
        job?.optionsJson,
        null,
        row.startedBy === null ? null : (starters.get(row.startedBy) ?? null),
      );
    });
  });

const withFiles = (db: AppDbType, found: ScanRow[], unsealer: Unsealer): Effect.Effect<ScanStatus[], DbError> =>
  found.length === 0
    ? Effect.succeed([])
    : Effect.gen(function* () {
        const ids = found.map((row) => row.id);
        const files = yield* Effect.tryPromise({
          try: () =>
            db
              .select({
                scanId: scanFiles.scanId,
                name: scanFiles.name,
                sizeBytes: scanFiles.sizeBytes,
                contentType: scanFiles.contentType,
              })
              .from(scanFiles)
              .where(and(inArray(scanFiles.scanId, ids), inArray(scanFiles.name, [...SCAN_SERVABLE_FILES])))
              .orderBy(asc(scanFiles.name)),
          catch: toDbError,
        });
        const counts = yield* Effect.tryPromise({
          try: () =>
            db
              .select({
                scanId: scanFindings.scanId,
                status: scanFindings.status,
                severity: scanFindings.severity,
                origin: scanFindings.origin,
                total: sql<number>`count(*)::int`,
              })
              .from(scanFindings)
              .where(inArray(scanFindings.scanId, ids))
              .groupBy(scanFindings.scanId, scanFindings.status, scanFindings.severity, scanFindings.origin),
          catch: toDbError,
        });
        const { rows, jobs: runners } = yield* openStatusText(unsealer, found, yield* runnersOf(db, ids));
        const archives = yield* scanArchivesEffect(db, ids, unsealer);
        const starters = yield* startersOf(db, found);
        const resumers = yield* Effect.tryPromise({
          try: () =>
            db
              .select({ id: scans.id, resumes: scans.resumesScanId })
              .from(scans)
              .where(inArray(scans.resumesScanId, ids)),
          catch: toDbError,
        });
        return rows.map((row) => {
          const job = runners.find((runner) => runner.scanId === row.id);
          return scanRowToStatus(
            row,
            files
              .filter((file) => file.scanId === row.id)
              .map(({ name, sizeBytes, contentType }) => ({ name, sizeBytes, contentType })),
            summaryOf(
              row,
              counts.filter((count) => count.scanId === row.id),
            ),
            runnerOfJob(job),
            archives.get(row.id) ?? null,
            job?.optionsJson,
            resumers.find((resumer) => resumer.resumes === row.id)?.id ?? null,
            row.startedBy === null ? null : (starters.get(row.startedBy) ?? null),
          );
        });
      });

export const scanReads = (db: AppDbType, masterKey?: string): ScanReads => ({
  list: (accountId, limit, cursor, filter): Effect.Effect<ScanPage, DbError> =>
    Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(scans)
          .where(
            and(
              eq(scans.tenantId, accountId),
              cursor ? gt(scans.id, cursor) : undefined,
              filter?.repoId ? eq(scans.repoId, filter.repoId) : undefined,
              filter?.status ? eq(scans.status, filter.status) : undefined,
            ),
          )
          .orderBy(asc(scans.id))
          .limit(limit + 1),
      catch: toDbError,
    }).pipe(
      Effect.flatMap((rows) =>
        unsealerEffect(db, masterKey, accountId).pipe(
          Effect.flatMap((unsealer) => withFiles(db, rows.slice(0, limit), unsealer)),
          Effect.map((page) => ({ scans: page, nextCursor: rows.length > limit ? rows[limit - 1].id : null })),
        ),
      ),
    ),

  get: (accountId, scanId) =>
    Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(scans)
          .where(and(eq(scans.tenantId, accountId), eq(scans.id, scanId))),
      catch: toDbError,
    }).pipe(
      Effect.flatMap((rows) =>
        Effect.flatMap(unsealerEffect(db, masterKey, accountId), (unsealer) => withFiles(db, rows, unsealer)),
      ),
      Effect.map((found) => found[0] ?? null),
    ),

  file: (accountId, scanId, name) =>
    Effect.tryPromise({
      try: () =>
        db
          .select({ r2Key: scanFiles.r2Key, contentType: scanFiles.contentType })
          .from(scanFiles)
          .where(and(eq(scanFiles.tenantId, accountId), eq(scanFiles.scanId, scanId), eq(scanFiles.name, name))),
      catch: toDbError,
    }).pipe(Effect.map((rows) => rows[0] ?? null)),
});

const startColumnsOf = (start: ScanStart | undefined) => ({
  startChannel: start?.channel ?? null,
  startedBy:
    start?.userId === undefined
      ? null
      : sql<string | null>`(select ${authUser.partyId} from ${authUser} where ${authUser.id} = ${start.userId})`,
  cliAccessId: start?.cliAccessId ?? null,
  startHint: start?.channel === "cli" ? (start.hint ?? null) : null,
});

const createStatements = (
  db: AppDbType,
  params: ScanParams,
  repoId: string,
  nowMs: number,
  start: ScanStart | undefined,
) => {
  const stalled = db
    .select({ id: scans.id })
    .from(scans)
    .where(and(eq(scans.repoId, repoId), stalledScansSql(nowMs)));
  return [
    db
      .insert(tenantCreditLedger)
      .select(
        db
          .select({
            id: sql<string>`gen_random_uuid()`.as("id"),
            tenantId: tenantCreditLedger.tenantId,
            kind: sql<string>`'scan_settle'`.as("kind"),
            amountUsd: sql<string>`-${tenantCreditLedger.amountUsd}`.as("amount_usd"),
            scanId: tenantCreditLedger.scanId,
            idempotencyKey: sql<string | null>`null`.as("idempotency_key"),
            note: sql<string>`'the scan stalled and was closed by a newer request'`.as("note"),
            createdAt: sql<Date>`now()`.as("created_at"),
          })
          .from(tenantCreditLedger)
          .where(and(eq(tenantCreditLedger.kind, "scan_hold"), inArray(tenantCreditLedger.scanId, stalled))),
      )
      .onConflictDoNothing(),
    db
      .update(scanRunnerJobs)
      .set({ state: "cancelled", finishedAt: new Date() })
      .where(and(inArray(scanRunnerJobs.scanId, stalled), inArray(scanRunnerJobs.state, ["queued", "claimed"]))),
    db.delete(scanFindings).where(inArray(scanFindings.scanId, stalled)),
    db
      .update(scans)
      .set({
        status: "failed",
        step: null,
        finishedAt: new Date(),
        error: "the scan stalled and was closed by a newer request",
        updatedAt: new Date(),
      })
      .where(and(eq(scans.repoId, repoId), stalledScansSql(nowMs))),
    db.insert(scans).values({
      id: params.scanId,
      tenantId: params.accountId,
      repo: params.repo,
      repoId,
      ref: params.ref ?? null,
      resumesScanId: params.resumesScanId ?? null,
      fixCheckOf: params.fixCheckOf ?? null,
      kind: params.kind ?? "full",
      status: "queued",
      skill: params.options.skill,
      model: recordedModelOf(params),
      effort: params.options.effort,
      profile: params.options.profile,
      maxBudgetUsd: params.options.maxBudgetUsd.toFixed(2),
      keySource: params.keySource ?? "platform",
      ...startColumnsOf(start),
      createdAt: new Date(params.createdAt),
    }),
  ] as const;
};

const RESUMES_UNIQUE_CONSTRAINT = "uq_scans_resumes_scan_id";

const createErrorOf = (cause: unknown): DbError | Conflict => {
  if (pgErrorCode(cause) !== PG_UNIQUE_VIOLATION) return toDbError(cause);
  return new Conflict({
    message:
      pgErrorConstraint(cause) === RESUMES_UNIQUE_CONSTRAINT
        ? SCANS_RESUME_ALREADY_RESUMED_MESSAGE
        : ACTIVE_SCAN_CONFLICT,
  });
};

const activeConflictOf =
  (db: AppDbType, repoId: string) =>
  (error: Conflict): Effect.Effect<never, DbError | Conflict> =>
    error.message === SCANS_RESUME_ALREADY_RESUMED_MESSAGE
      ? Effect.fail(error)
      : Effect.tryPromise({
          try: () =>
            db
              .select({ id: scans.id })
              .from(scans)
              .where(and(eq(scans.repoId, repoId), eq(scans.kind, "full"), liveScanStateSql()))
              .limit(1),
          catch: toDbError,
        }).pipe(
          Effect.flatMap(([active]) =>
            Effect.fail(
              new Conflict({ message: active ? `${ACTIVE_SCAN_CONFLICT}: ${active.id}` : ACTIVE_SCAN_CONFLICT }),
            ),
          ),
        );

const usageColumnsOf = (usage: ScanUsage) => ({
  inputTokens: usage.inputTokens,
  outputTokens: usage.outputTokens,
  cacheReadTokens: usage.cacheReadTokens,
  cacheWriteTokens: usage.cacheWriteTokens,
  costUsd: usage.costUsd.toFixed(4),
  phaseUsage: usage.phases ?? null,
  turns: usage.turns,
  durationMs: usage.durationMs,
});

const endedScanWriteEffect = (
  db: AppDbType,
  accountId: string,
  scanId: string,
  patch: ScanPatch,
  spent: Partial<ReturnType<typeof usageColumnsOf>>,
): Effect.Effect<void, DbError> =>
  Effect.gen(function* () {
    if (patch.usage)
      yield* Effect.tryPromise({
        try: () =>
          db
            .update(scans)
            .set(spent)
            .where(and(eq(scans.tenantId, accountId), eq(scans.id, scanId), endedScanStateSql())),
        catch: toDbError,
      });
    const [row] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ status: scans.status })
          .from(scans)
          .where(and(eq(scans.tenantId, accountId), eq(scans.id, scanId))),
      catch: toDbError,
    });
    const repeat = patch.status !== undefined && patch.status === row?.status;
    const dropped = Object.keys(patch).filter(
      (key) => key !== "usage" && !(repeat && (key === "status" || (key === "error" && patch.error === null))),
    );
    if (dropped.length > 0)
      yield* Effect.sync(() =>
        log.warn("scan ledger: the scan has ended, so a write changed nothing", { scanId, accountId, dropped }),
      );
  });

const scanWrites = (
  db: AppDbType,
  masterKey?: string,
): Omit<ScanRepo, "create" | "lockActiveScans" | "lockFreePlaces"> => ({
  ...scanReads(db, masterKey),

  ensureRepo: (accountId, url, provider, places) =>
    Effect.tryPromise({
      try: async () => {
        const identity = repoIdentityOf(url, provider);
        const claim = async () => {
          if (places) {
            const [existing] = await db
              .select({ id: scanRepos.id })
              .from(scanRepos)
              .where(sameRepoIdentity(accountId, identity));
            if (!existing) await requireRepoPlace(db, accountId, places);
          }
          await db
            .insert(scanRepos)
            .values({ tenantId: accountId, ...identity, url: displayRepoUrlOf(url, provider) })
            .onConflictDoNothing();
          const rows = await db
            .select({ id: scanRepos.id, canonical: scanRepos.canonical, url: scanRepos.url })
            .from(scanRepos)
            .where(sameRepoIdentity(accountId, identity))
            .for("update");
          return rows.at(0);
        };
        const row = (await claim()) ?? (await claim());
        if (!row) throw new Error("ensureRepo: the Repo was renamed away twice");
        return row;
      },
      catch: (cause) => (cause instanceof Conflict ? cause : toDbError(cause)),
    }),

  restoreRepo: (accountId, repoId, userId, places) =>
    Effect.tryPromise({
      try: async () => {
        const [row] = await db
          .select({ removedAt: scanRepos.removedAt })
          .from(scanRepos)
          .where(and(eq(scanRepos.tenantId, accountId), eq(scanRepos.id, repoId)));
        if (!row?.removedAt) return;
        if (!(await restoreRemovedRepo(db, accountId, eq(scanRepos.id, repoId), places)))
          throw new Conflict(places.refusal);
        if (userId === undefined) return;
        await insertAuditEntry(db, {
          actorPartyId: await actorPartyOf(db, userId),
          action: "repo.restored",
          subjectId: repoId,
          tenantId: accountId,
        });
      },
      catch: (cause) => (cause instanceof Conflict ? cause : toDbError(cause)),
    }),

  mark: (accountId, scanId, patch) => {
    const ended = patch.status === "succeeded" || patch.status === "failed";
    const sealedError: Effect.Effect<string | null | undefined, DbError | ExternalError> =
      patch.error === undefined || patch.error === null
        ? Effect.succeed(patch.error)
        : sealerEffect(db, masterKey, accountId).pipe(
            Effect.flatMap((sealer) =>
              Effect.tryPromise({ try: () => sealer.text(patch.error ?? ""), catch: toExternalError }),
            ),
            Effect.catchTags({
              ExternalError: () => Effect.succeed(SEAL_FAILED_ERROR),
              DbError: () => Effect.succeed(SEAL_FAILED_ERROR),
            }),
          );
    const thisScan = and(eq(scans.tenantId, accountId), eq(scans.id, scanId));
    const spent = patch.usage ? usageColumnsOf(patch.usage) : {};
    return sealedError.pipe(
      Effect.flatMap((error) =>
        Effect.tryPromise({
          try: () => {
            const update = db
              .update(scans)
              .set({
                ...(patch.status !== undefined && { status: patch.status }),
                ...(patch.step !== undefined && { step: patch.step }),
                ...(error !== undefined && { error }),
                ...(patch.commitSha !== undefined && { commitSha: patch.commitSha }),
                ...(patch.branch !== undefined && { branch: patch.branch }),
                ...(patch.resumesScanId === null && { resumesScanId: null }),
                ...(ended && { finishedAt: new Date(), step: null }),
                ...spent,
                updatedAt: new Date(),
              })
              .where(and(thisScan, liveScanStateSql()))
              .returning({ id: scans.id });
            if (patch.status !== "failed") return update;
            const changed = db.$with("changed").as(update);
            const cleared = db.$with("cleared").as(
              db
                .delete(scanFindings)
                .where(inArray(scanFindings.scanId, db.select({ id: changed.id }).from(changed)))
                .returning({ id: scanFindings.id }),
            );
            return db.with(changed, cleared).select({ id: changed.id }).from(changed);
          },
          catch: toDbError,
        }),
      ),
      Effect.flatMap((changed) =>
        changed.length > 0 ? Effect.void : endedScanWriteEffect(db, accountId, scanId, patch, spent),
      ),
    );
  },

  heartbeat: (accountId, scanId) =>
    Effect.tryPromise({
      try: () =>
        db
          .update(scans)
          .set({ updatedAt: new Date() })
          .where(and(eq(scans.tenantId, accountId), eq(scans.id, scanId), liveScanStateSql())),
      catch: toDbError,
    }).pipe(Effect.asVoid),

  addFiles: (accountId, scanId, files) =>
    files.length === 0
      ? Effect.void
      : Effect.tryPromise({
          try: () =>
            db
              .insert(scanFiles)
              .values(
                files.map((file) => ({
                  tenantId: accountId,
                  scanId,
                  name: file.name,
                  r2Key: file.r2Key,
                  sizeBytes: file.sizeBytes,
                  contentType: file.contentType,
                })),
              )
              .onConflictDoUpdate({
                target: [scanFiles.scanId, scanFiles.name],
                set: {
                  sizeBytes: sql`excluded.size_bytes`,
                  contentType: sql`excluded.content_type`,
                  r2Key: sql`excluded.r2_key`,
                },
              }),
          catch: toDbError,
        }).pipe(Effect.asVoid),

  activeSince: (accountId, nowMs) => activeScansEffect(db, accountId, nowMs, masterKey),
  freeUse: (accountId, nowMs) => freeUseEffect(db, accountId, new Date(nowMs)),
  stop: (accountId, scanId, now) => stopScanEffect(db, accountId, scanId, now),
  stoppedUsage: (accountId, scanId, usage) => stoppedUsageEffect(db, accountId, scanId, usage),
  runnerTokenHash: (accountId, runnerId) =>
    findRunnerTokenHashEffect(db, accountId, runnerId).pipe(Effect.map((found) => found?.tokenHash ?? null)),
  resumeSource: (accountId, scanId) =>
    Effect.flatMap(unsealerEffect(db, masterKey, accountId), (unsealer) =>
      resumeSourceEffect(db, accountId, scanId, unsealer),
    ),
  fixCheckSource: (accountId, scanId) => fixCheckSourceEffect(db, accountId, scanId),
  openProblemFingerprints: (accountId, branchId) =>
    Effect.flatMap(unsealerEffect(db, masterKey, accountId), (unsealer) =>
      openProblemsEffect(db, accountId, branchId, Number.POSITIVE_INFINITY, unsealer),
    ).pipe(Effect.map((open) => open.map(({ fingerprint }) => fingerprint))),
  unsealer: (accountId) => unsealerEffect(db, masterKey, accountId),
});

export const stopScanEffect = (
  db: AppDbType,
  accountId: string,
  scanId: string,
  now: Date,
): Effect.Effect<void, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const stopped = yield* Effect.tryPromise({
      try: () => {
        const ended = db.$with("ended").as(
          db
            .update(scans)
            .set({ status: "stopped", step: null, finishedAt: now, updatedAt: now })
            .where(and(eq(scans.tenantId, accountId), eq(scans.id, scanId), liveScanStateSql()))
            .returning({ id: scans.id }),
        );
        const cleared = db.$with("cleared").as(
          db
            .delete(scanFindings)
            .where(inArray(scanFindings.scanId, db.select({ id: ended.id }).from(ended)))
            .returning({ id: scanFindings.id }),
        );
        return db.with(ended, cleared).select({ id: ended.id }).from(ended);
      },
      catch: toDbError,
    });
    if (stopped.length === 0) {
      const [found] = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ id: scans.id })
            .from(scans)
            .where(and(eq(scans.tenantId, accountId), eq(scans.id, scanId))),
        catch: toDbError,
      });
      if (!found) return yield* new NotFound({ message: "Scan not found" });
      return yield* new Conflict({ message: SCAN_ALREADY_ENDED });
    }
    yield* Effect.tryPromise({
      try: () =>
        db
          .update(scanRunnerJobs)
          .set({ state: "cancelled", finishedAt: now })
          .where(and(eq(scanRunnerJobs.scanId, scanId), inArray(scanRunnerJobs.state, ["queued", "claimed"]))),
      catch: toDbError,
    });
  });

export const stoppedUsageEffect = (
  db: AppDbType,
  accountId: string,
  scanId: string,
  usage: ScanUsage,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(scans)
        .set(usageColumnsOf(usage))
        .where(and(eq(scans.tenantId, accountId), eq(scans.id, scanId), eq(scans.status, "stopped"))),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const neonScanRepo = (db: DbConnectType, masterKey?: string): ScanRepo => ({
  ...scanWrites(db, masterKey),
  lockActiveScans: () => Effect.void,
  lockFreePlaces: () => Effect.void,
  create: (params, repoId, nowMs, start) =>
    Effect.tryPromise({
      try: () => db.batch(createStatements(db, params, repoId, nowMs, start)),
      catch: createErrorOf,
    }).pipe(Effect.catchTag("Conflict", activeConflictOf(db, repoId)), Effect.asVoid),
});

export const tenantScanRepo = (db: AppTxDbType & Pick<TenantDbType, "execute">, masterKey?: string): ScanRepo => ({
  ...scanWrites(db, masterKey),
  lockActiveScans: (accountId) =>
    Effect.tryPromise({
      try: () => db.execute(sql`select pg_advisory_xact_lock(hashtext(${`active-scans:${accountId}`}))`),
      catch: toDbError,
    }).pipe(Effect.asVoid),
  lockFreePlaces: (accountId) => lockFreePlacesEffect(db, accountId),
  create: (params, repoId, nowMs, start) =>
    Effect.tryPromise({
      try: () =>
        db.transaction(async (savepoint) => {
          const [settleStalled, cancelJobs, expireStalled, insertScan, ...markPrivate] = createStatements(
            savepoint,
            params,
            repoId,
            nowMs,
            start,
          );
          await settleStalled;
          await cancelJobs;
          await expireStalled;
          await insertScan;
          await Promise.all(markPrivate);
        }),
      catch: createErrorOf,
    }).pipe(Effect.catchTag("Conflict", activeConflictOf(db, repoId))),
});
