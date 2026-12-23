import { and, count, countDistinct, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { CommitTotals } from "@repo/contracts/elise";
import { scanFindings, scans } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { notDiffScanSql } from "#/modules/scan-lifecycle";

export const commitTotalsEffect = (
  db: AppDbType,
  tenantId: string,
  { repoId, commitSha }: { repoId: string; commitSha?: string | null },
): Effect.Effect<CommitTotals | undefined, DbError> =>
  Effect.tryPromise({
    try: async () => {
      if (!commitSha) return undefined;
      const ofCommit = and(
        eq(scans.tenantId, tenantId),
        eq(scans.repoId, repoId),
        eq(scans.commitSha, commitSha),
        eq(scans.status, "succeeded"),
        eq(scans.verifyOnly, false),
        notDiffScanSql(),
      );
      const [read] = await db
        .select({
          scans: count(),
          unfinished: sql<number>`count(*) filter (where ${scans.partial})`.mapWith(Number),
        })
        .from(scans)
        .where(ofCommit);
      if (read.scans < 2) return undefined;
      const problems = await db
        .select({ fingerprint: scanFindings.fingerprint, scans: countDistinct(scanFindings.scanId) })
        .from(scanFindings)
        .innerJoin(scans, eq(scans.id, scanFindings.scanId))
        .where(ofCommit)
        .groupBy(scanFindings.fingerprint);
      return {
        ...read,
        findings: problems.length,
        reportedBy: Object.fromEntries(problems.map((row) => [row.fingerprint, row.scans])),
      };
    },
    catch: toDbError,
  });
