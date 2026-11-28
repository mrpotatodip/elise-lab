import { and, eq, inArray, isNotNull, isNull, not, or } from "drizzle-orm";
import { Effect } from "effect";
import { scanFiles, scanFindings, scanRepoBranches, scanRepos, scans } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { repoIdentityOf, sameRepoIdentity, type NewScanFile } from "#/modules/scan-ledger";
import type { NewFindingRow, NewScanRow } from "#/modules/scan-records/types";

export type DemoCopy = { repoId: string; scanId: string };

export const findDemoEffect = (db: AppDbType, tenantId: string): Effect.Effect<DemoCopy | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ repoId: scanRepos.id, scanId: scans.id })
        .from(scanRepos)
        .innerJoin(scans, and(eq(scans.repoId, scanRepos.id), eq(scans.isDemo, true)))
        .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.isDemo, true), isNull(scanRepos.removedAt))),
    catch: toDbError,
  }).pipe(Effect.map(([found]) => found ?? null));

export const deleteStaleDemoEffect = (
  db: AppDbType,
  tenantId: string,
  repoUrl: string,
): Effect.Effect<string[], DbError> =>
  Effect.tryPromise({
    try: async () => {
      const stale = and(
        eq(scanRepos.tenantId, tenantId),
        or(
          and(eq(scanRepos.isDemo, true), isNotNull(scanRepos.removedAt)),
          and(sameRepoIdentity(tenantId, repoIdentityOf(repoUrl)), not(scanRepos.isDemo)),
        ),
      );
      const files = await db
        .select({ r2Key: scanFiles.r2Key })
        .from(scanFiles)
        .innerJoin(scans, eq(scans.id, scanFiles.scanId))
        .where(
          and(
            eq(scanFiles.tenantId, tenantId),
            inArray(scans.repoId, db.select({ id: scanRepos.id }).from(scanRepos).where(stale)),
          ),
        );
      await db.delete(scanRepos).where(stale);
      return files.map((file) => file.r2Key);
    },
    catch: toDbError,
  });

export const insertDemoRepoEffect = (
  db: AppDbType,
  tenantId: string,
  repoUrl: string,
  branch: string,
): Effect.Effect<{ repoId: string; branchId: string } | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [repo] = await db
        .insert(scanRepos)
        .values({ tenantId, ...repoIdentityOf(repoUrl), url: repoUrl, isDemo: true, defaultBranch: branch })
        .onConflictDoNothing()
        .returning({ id: scanRepos.id });
      if (!repo) return null;
      const [row] = await db
        .insert(scanRepoBranches)
        .values({ tenantId, repoId: repo.id, name: branch })
        .returning({ id: scanRepoBranches.id });
      return { repoId: repo.id, branchId: row.id };
    },
    catch: toDbError,
  });

export const insertDemoScanEffect = (
  db: AppDbType,
  scan: NewScanRow,
  findings: NewFindingRow[],
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: async () => {
      await db.insert(scans).values(scan);
      if (findings.length > 0) await db.insert(scanFindings).values(findings);
    },
    catch: toDbError,
  });

export const insertDemoFilesEffect = (
  db: AppDbType,
  tenantId: string,
  scanId: string,
  files: NewScanFile[],
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.insert(scanFiles).values(files.map((file) => ({ ...file, tenantId, scanId }))),
    catch: toDbError,
  }).pipe(Effect.asVoid);
