import { and, asc, desc, eq, inArray, isNull, lt, ne, notExists, sql } from "drizzle-orm";
import { Effect } from "effect";
import {
  UPLOAD_APP_CODES,
  type RenamedUploadApp,
  type ScanArchiveRef,
  type UploadArchive,
} from "@repo/contracts/elise";
import {
  scanArchiveLinks,
  scanRepos,
  scanRunnerJobs,
  scans,
  scanUploadArchives,
  type TScanUploadArchive,
} from "@repo/db-elise/schema";
import type { AppDbType, TenantDbType } from "#/lib/db-connection";
import { Conflict, Invalid, NotFound, toDbError, type DbError } from "#/lib/effect-query";
import { PG_UNIQUE_VIOLATION, pgErrorCode, pgErrorConstraint } from "#/lib/pg-error";
import { actorPartyOf, insertAuditEntry } from "#/modules/audit-trail";
import { liveScansSql } from "#/modules/scan-lifecycle";
import { PLAIN_ONLY, type Unsealer } from "#/modules/sealed-data";
import {
  ARCHIVE_NOT_IN_APP,
  NOT_AN_UPLOAD_APP,
  REPO_HAS_ACTIVE_SCAN,
  REPO_NOT_FOUND,
  UPLOAD_APP_NAME_CONSTRAINT,
  UPLOAD_APP_NAME_TAKEN,
  UPLOAD_APP_NAME_TAKEN_BY_REMOVED,
  UPLOAD_APP_NOT_FOUND,
  UPLOAD_ARCHIVE_NOT_FOUND,
} from "#/modules/archives/constants";

export const archiveViewOf = (row: TScanUploadArchive): UploadArchive => ({
  id: row.id,
  repoId: row.repoId,
  label: row.label,
  sizeBytes: row.sizeBytes,
  contentSha256: row.contentSha256,
  uploadedAt: row.uploadedAt.toISOString(),
});

export const findUploadAppEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
): Effect.Effect<{ id: string }, NotFound | DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ id: scanRepos.id })
        .from(scanRepos)
        .where(
          and(
            eq(scanRepos.tenantId, tenantId),
            eq(scanRepos.id, repoId),
            eq(scanRepos.provider, "upload"),
            isNull(scanRepos.removedAt),
          ),
        ),
    catch: toDbError,
  }).pipe(
    Effect.flatMap(([row]) =>
      row ? Effect.succeed(row) : Effect.fail(new NotFound({ message: UPLOAD_APP_NOT_FOUND })),
    ),
  );

export const lockUploadsEffect = (db: Pick<TenantDbType, "execute">, tenantId: string): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.execute(sql`select pg_advisory_xact_lock(hashtext(${`uploads:${tenantId}`}))`),
    catch: toDbError,
  }).pipe(Effect.asVoid);

const lockRepoForChangeEffect = (db: AppDbType, tenantId: string, repoId: string) =>
  Effect.gen(function* () {
    const [repo] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ provider: scanRepos.provider, url: scanRepos.url })
          .from(scanRepos)
          .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId), isNull(scanRepos.removedAt)))
          .for("update"),
      catch: toDbError,
    });
    if (!repo) return yield* new NotFound({ message: REPO_NOT_FOUND });
    const [live] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: scans.id })
          .from(scans)
          .where(and(eq(scans.tenantId, tenantId), eq(scans.repoId, repoId), liveScansSql(Date.now())))
          .limit(1),
      catch: toDbError,
    });
    return { ...repo, hasLiveScan: live !== undefined };
  });

export const removeUploadAppEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  userId: string,
): Effect.Effect<string[], NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const locked = yield* lockRepoForChangeEffect(db, tenantId, repoId);
    if (locked.hasLiveScan) return yield* new Conflict({ message: REPO_HAS_ACTIVE_SCAN });
    return yield* Effect.tryPromise({
      try: async () => {
        const actorPartyId = await actorPartyOf(db, userId);
        const deleted = await db
          .delete(scanUploadArchives)
          .where(and(eq(scanUploadArchives.tenantId, tenantId), eq(scanUploadArchives.repoId, repoId)))
          .returning({ r2Key: scanUploadArchives.r2Key });
        await db
          .update(scanRepos)
          .set({ removedAt: new Date(), projectId: null, projectRole: null })
          .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId)));
        // SAFETY: the tenant transaction's insert answers like the pool's one AuditDb names, and access_audit_log has no row-level security.
        await insertAuditEntry(db as never, { actorPartyId, action: "repo.removed", subjectId: repoId, tenantId });
        return deleted.map((row) => row.r2Key);
      },
      catch: toDbError,
    });
  });

export const renameUploadAppEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  userId: string,
  name: string,
): Effect.Effect<RenamedUploadApp, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const locked = yield* lockRepoForChangeEffect(db, tenantId, repoId);
    if (locked.provider !== "upload")
      return yield* new Conflict({ message: NOT_AN_UPLOAD_APP, code: UPLOAD_APP_CODES.notUploadApp });
    const renamed = { id: repoId, name };
    if (locked.url === name) return renamed;
    const [holder] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ removedAt: scanRepos.removedAt })
          .from(scanRepos)
          .where(
            and(
              eq(scanRepos.tenantId, tenantId),
              eq(scanRepos.provider, "upload"),
              isNull(scanRepos.host),
              eq(scanRepos.canonical, name.toLowerCase()),
              ne(scanRepos.id, repoId),
            ),
          )
          .limit(1),
      catch: toDbError,
    });
    if (holder)
      return yield* new Conflict({
        message: holder.removedAt === null ? UPLOAD_APP_NAME_TAKEN : UPLOAD_APP_NAME_TAKEN_BY_REMOVED,
        code: UPLOAD_APP_CODES.nameTaken,
      });
    if (locked.hasLiveScan) return yield* new Conflict({ message: REPO_HAS_ACTIVE_SCAN });
    yield* Effect.tryPromise({
      try: async () => {
        const actorPartyId = await actorPartyOf(db, userId);
        await db
          .update(scanRepos)
          .set({ url: name, canonical: name.toLowerCase() })
          .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId)));
        await db
          .update(scans)
          .set({ repo: name })
          .where(and(eq(scans.tenantId, tenantId), eq(scans.repoId, repoId)));
        await db
          .update(scanRunnerJobs)
          .set({ repoUrl: name })
          .where(
            and(
              eq(scanRunnerJobs.tenantId, tenantId),
              inArray(
                scanRunnerJobs.scanId,
                db
                  .select({ id: scans.id })
                  .from(scans)
                  .where(and(eq(scans.tenantId, tenantId), eq(scans.repoId, repoId))),
              ),
            ),
          );
        // SAFETY: the tenant transaction's insert answers like the pool's one AuditDb names, and access_audit_log has no row-level security.
        await insertAuditEntry(db as never, {
          actorPartyId,
          action: "repo.renamed",
          subjectId: repoId,
          tenantId,
          before: { name: locked.url },
          after: { name },
        });
      },
      catch: (cause) =>
        pgErrorCode(cause) === PG_UNIQUE_VIOLATION && pgErrorConstraint(cause) === UPLOAD_APP_NAME_CONSTRAINT
          ? new Conflict({ message: UPLOAD_APP_NAME_TAKEN, code: UPLOAD_APP_CODES.nameTaken })
          : toDbError(cause),
    });
    return renamed;
  });

export const listArchivesEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  unsealer: Unsealer = PLAIN_ONLY,
): Effect.Effect<UploadArchive[], DbError> =>
  Effect.tryPromise({
    try: async () => {
      const rows = await db
        .select()
        .from(scanUploadArchives)
        .where(and(eq(scanUploadArchives.tenantId, tenantId), eq(scanUploadArchives.repoId, repoId)))
        .orderBy(desc(scanUploadArchives.uploadedAt), desc(scanUploadArchives.id));
      return Promise.all(rows.map(async (row) => archiveViewOf({ ...row, label: await unsealer.text(row.label) })));
    },
    catch: toDbError,
  });

export const archiveUsageEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
): Effect.Effect<{ inApp: number; inAccount: number; storedBytes: number }, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({
          inApp: sql<number>`count(*) filter (where ${scanUploadArchives.repoId} = ${repoId})`.mapWith(Number),
          inAccount: sql<number>`count(*)`.mapWith(Number),
          storedBytes: sql<number>`coalesce(sum(${scanUploadArchives.sizeBytes}), 0)`.mapWith(Number),
        })
        .from(scanUploadArchives)
        .where(eq(scanUploadArchives.tenantId, tenantId)),
    catch: toDbError,
  }).pipe(Effect.map(([usage]) => usage ?? { inApp: 0, inAccount: 0, storedBytes: 0 }));

export const deleteExpiredArchivesEffect = (
  db: AppDbType,
  before: Date,
  limit: number,
): Effect.Effect<string[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .delete(scanUploadArchives)
        .where(
          inArray(
            scanUploadArchives.id,
            db
              .select({ id: scanUploadArchives.id })
              .from(scanUploadArchives)
              .where(
                and(
                  lt(scanUploadArchives.uploadedAt, before),
                  notExists(
                    db
                      .select({ scanId: scanArchiveLinks.scanId })
                      .from(scanArchiveLinks)
                      .where(eq(scanArchiveLinks.archiveId, scanUploadArchives.id)),
                  ),
                ),
              )
              .orderBy(asc(scanUploadArchives.uploadedAt))
              .limit(limit),
          ),
        )
        .returning({ r2Key: scanUploadArchives.r2Key }),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows.map((row) => row.r2Key)));

export const sampleUploadAppsEffect = (
  db: AppDbType,
  limit: number,
): Effect.Effect<{ tenantId: string; id: string }[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ tenantId: scanRepos.tenantId, id: scanRepos.id })
        .from(scanRepos)
        .where(eq(scanRepos.provider, "upload"))
        .orderBy(sql`random()`)
        .limit(limit),
    catch: toDbError,
  });

export const archiveKeysAmongEffect = (db: AppDbType, keys: readonly string[]): Effect.Effect<Set<string>, DbError> =>
  keys.length === 0
    ? Effect.succeed(new Set())
    : Effect.tryPromise({
        try: () =>
          db
            .select({ r2Key: scanUploadArchives.r2Key })
            .from(scanUploadArchives)
            .where(inArray(scanUploadArchives.r2Key, [...keys])),
        catch: toDbError,
      }).pipe(Effect.map((rows) => new Set(rows.map((row) => row.r2Key))));

export type NewArchive = {
  id: string;
  tenantId: string;
  repoId: string;
  label: string;
  r2Key: string;
  sizeBytes: number;
  contentSha256: string;
};

export const insertArchiveEffect = (db: AppDbType, archive: NewArchive): Effect.Effect<UploadArchive, DbError> =>
  Effect.tryPromise({ try: () => db.insert(scanUploadArchives).values(archive).returning(), catch: toDbError }).pipe(
    Effect.map(([row]) => archiveViewOf(row)),
  );

export type ScanArchiveLink = { scanId: string; repoId: string; archiveId: string; branch: string };

export const linkScanArchiveEffect = (
  db: AppDbType,
  tenantId: string,
  link: ScanArchiveLink,
): Effect.Effect<void, Invalid | DbError> =>
  Effect.gen(function* () {
    const [archive] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ label: scanUploadArchives.label, contentSha256: scanUploadArchives.contentSha256 })
          .from(scanUploadArchives)
          .where(
            and(
              eq(scanUploadArchives.tenantId, tenantId),
              eq(scanUploadArchives.repoId, link.repoId),
              eq(scanUploadArchives.id, link.archiveId),
            ),
          ),
      catch: toDbError,
    });
    if (!archive) return yield* new Invalid({ message: ARCHIVE_NOT_IN_APP });
    yield* Effect.tryPromise({
      try: async () => {
        await db.insert(scanArchiveLinks).values({
          scanId: link.scanId,
          tenantId,
          archiveId: link.archiveId,
          label: archive.label,
          contentSha256: archive.contentSha256,
        });
        await db
          .update(scans)
          .set({ branch: link.branch, commitSha: archive.contentSha256 })
          .where(and(eq(scans.tenantId, tenantId), eq(scans.id, link.scanId)));
      },
      catch: toDbError,
    });
  });

export const scanArchivesEffect = (
  db: AppDbType,
  scanIds: readonly string[],
  unsealer: Unsealer = PLAIN_ONLY,
): Effect.Effect<Map<string, ScanArchiveRef>, DbError> =>
  scanIds.length === 0
    ? Effect.succeed(new Map())
    : Effect.tryPromise({
        try: async () => {
          const rows = await db
            .select({
              scanId: scanArchiveLinks.scanId,
              id: scanArchiveLinks.archiveId,
              label: scanArchiveLinks.label,
              contentSha256: scanArchiveLinks.contentSha256,
            })
            .from(scanArchiveLinks)
            .where(inArray(scanArchiveLinks.scanId, [...scanIds]));
          return new Map(
            await Promise.all(
              rows.map(async ({ scanId, ...archive }): Promise<[string, ScanArchiveRef]> => [
                scanId,
                { ...archive, label: await unsealer.text(archive.label) },
              ]),
            ),
          );
        },
        catch: toDbError,
      });

export const scanArchiveOfEffect = (
  db: AppDbType,
  scanId: string,
  unsealer: Unsealer = PLAIN_ONLY,
): Effect.Effect<ScanArchiveRef | null, DbError> =>
  scanArchivesEffect(db, [scanId], unsealer).pipe(Effect.map((found) => found.get(scanId) ?? null));

export const archiveKeyEffect = (db: AppDbType, archiveId: string): Effect.Effect<string | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ r2Key: scanUploadArchives.r2Key })
        .from(scanUploadArchives)
        .where(eq(scanUploadArchives.id, archiveId)),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row?.r2Key ?? null));

export const deleteArchiveEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  archiveId: string,
): Effect.Effect<string, NotFound | DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .delete(scanUploadArchives)
        .where(
          and(
            eq(scanUploadArchives.tenantId, tenantId),
            eq(scanUploadArchives.repoId, repoId),
            eq(scanUploadArchives.id, archiveId),
          ),
        )
        .returning({ r2Key: scanUploadArchives.r2Key }),
    catch: toDbError,
  }).pipe(
    Effect.flatMap(([row]) =>
      row ? Effect.succeed(row.r2Key) : Effect.fail(new NotFound({ message: UPLOAD_ARCHIVE_NOT_FOUND })),
    ),
  );
