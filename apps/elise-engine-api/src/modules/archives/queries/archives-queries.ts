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
import type { AppDbType } from "#/lib/db-connection";
import { Conflict, Invalid, NotFound, toDbError, type DbError } from "#/lib/effect-query";
import { PG_UNIQUE_VIOLATION, pgErrorCode, pgErrorConstraint } from "#/lib/pg-error";
import { actorPartyOf, insertAuditEntry } from "#/modules/audit-trail";
import { liveScansSql } from "#/modules/scan-lifecycle";
import { PLAIN_ONLY, type Unsealer } from "#/modules/sealed-data";

export const REPO_HAS_ACTIVE_SCAN = "A Scan of this Repo is queued or running; stop it or wait for it first";
export const UPLOAD_APP_NOT_FOUND = "Upload app not found";
export const REPO_NOT_FOUND = "Repo not found";
export const UPLOAD_ARCHIVE_NOT_FOUND = "Upload not found";
export const NOT_AN_UPLOAD_APP = "Only an Upload app can be renamed";
export const UPLOAD_APP_NAME_TAKEN = "Another Upload app in this Account already has that name";
export const UPLOAD_APP_NAME_TAKEN_BY_REMOVED =
  "A removed Upload app in this Account has that name: restore it with `elise repos restore`, or pick another name";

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

export const removeUploadAppEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  userId: string,
): Effect.Effect<string[], NotFound | Conflict | DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [locked] = await db
        .select({ id: scanRepos.id })
        .from(scanRepos)
        .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId), isNull(scanRepos.removedAt)))
        .for("update");
      if (!locked) return "missing" as const;
      const [live] = await db
        .select({ id: scans.id })
        .from(scans)
        .where(and(eq(scans.tenantId, tenantId), eq(scans.repoId, repoId), liveScansSql(Date.now())))
        .limit(1);
      if (live) return "live" as const;
      const actorPartyId = await actorPartyOf(db, userId);
      const deleted = await db
        .delete(scanUploadArchives)
        .where(and(eq(scanUploadArchives.tenantId, tenantId), eq(scanUploadArchives.repoId, repoId)))
        .returning({ r2Key: scanUploadArchives.r2Key });
      await db
        .update(scanRepos)
        .set({ removedAt: new Date(), projectId: null })
        .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId)));
      // SAFETY: the tenant transaction's insert answers like the pool's one AuditDb names, and access_audit_log has no row-level security.
      await insertAuditEntry(db as never, { actorPartyId, action: "repo.removed", subjectId: repoId, tenantId });
      return deleted.map((row) => row.r2Key);
    },
    catch: toDbError,
  }).pipe(
    Effect.flatMap((result): Effect.Effect<string[], NotFound | Conflict> => {
      if (result === "missing") return Effect.fail(new NotFound({ message: REPO_NOT_FOUND }));
      if (result === "live") return Effect.fail(new Conflict({ message: REPO_HAS_ACTIVE_SCAN }));
      return Effect.succeed(result);
    }),
  );

const NAME_CONSTRAINT = "uq_scan_repos_tenant_identity";

export const renameUploadAppEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  userId: string,
  name: string,
): Effect.Effect<RenamedUploadApp, NotFound | Conflict | DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [locked] = await db
        .select({ id: scanRepos.id, provider: scanRepos.provider, url: scanRepos.url })
        .from(scanRepos)
        .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId), isNull(scanRepos.removedAt)))
        .for("update");
      if (!locked) return { kind: "missing" } as const;
      if (locked.provider !== "upload") return { kind: "git" } as const;
      if (locked.url === name) return { kind: "renamed", id: repoId, name } as const;
      const [holder] = await db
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
        .limit(1);
      if (holder) return { kind: "taken", holderRemoved: holder.removedAt !== null } as const;
      const [live] = await db
        .select({ id: scans.id })
        .from(scans)
        .where(and(eq(scans.tenantId, tenantId), eq(scans.repoId, repoId), liveScansSql(Date.now())))
        .limit(1);
      if (live) return { kind: "live" } as const;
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
      return { kind: "renamed", id: repoId, name } as const;
    },
    catch: (cause) =>
      pgErrorCode(cause) === PG_UNIQUE_VIOLATION && pgErrorConstraint(cause) === NAME_CONSTRAINT
        ? new Conflict({ message: UPLOAD_APP_NAME_TAKEN, code: UPLOAD_APP_CODES.nameTaken })
        : toDbError(cause),
  }).pipe(
    Effect.flatMap((result): Effect.Effect<RenamedUploadApp, NotFound | Conflict | DbError> => {
      switch (result.kind) {
        case "missing":
          return Effect.fail(new NotFound({ message: REPO_NOT_FOUND }));
        case "git":
          return Effect.fail(new Conflict({ message: NOT_AN_UPLOAD_APP, code: UPLOAD_APP_CODES.notUploadApp }));
        case "live":
          return Effect.fail(new Conflict({ message: REPO_HAS_ACTIVE_SCAN }));
        case "taken":
          return Effect.fail(
            new Conflict({
              message: result.holderRemoved ? UPLOAD_APP_NAME_TAKEN_BY_REMOVED : UPLOAD_APP_NAME_TAKEN,
              code: UPLOAD_APP_CODES.nameTaken,
            }),
          );
        case "renamed":
          return Effect.succeed({ id: result.id, name: result.name });
      }
    }),
  );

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

export const ARCHIVE_NOT_IN_APP = "archive_id: no such zip in this upload app";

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
