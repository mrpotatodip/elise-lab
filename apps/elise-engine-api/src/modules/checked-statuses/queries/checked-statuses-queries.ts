import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
import { Effect } from "effect";
import { scanFiles, scans } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { SCAN_RECORDS_PROFILE_SKILL } from "#/lib/profile-skill";
import { CHECKED_STATUSES_FACTS_FILE, CHECKED_STATUSES_SCANS_MAX } from "#/modules/checked-statuses/constants";

export type CheckedScan = { scanId: string; commit: string; model: string; effort: string; r2Key: string };

export const checkedScansEffect = (
  db: AppDbType,
  tenantId: string,
  scanId: string,
): Effect.Effect<CheckedScan[], DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [current] = await db
        .select({ repoId: scans.repoId })
        .from(scans)
        .where(and(eq(scans.tenantId, tenantId), eq(scans.id, scanId)));
      if (current === undefined) return [];
      const rows = await db
        .select({
          scanId: scans.id,
          commit: scans.commitSha,
          model: scans.model,
          effort: scans.effort,
          r2Key: scanFiles.r2Key,
        })
        .from(scans)
        .innerJoin(
          scanFiles,
          and(
            eq(scanFiles.scanId, scans.id),
            eq(scanFiles.tenantId, scans.tenantId),
            eq(scanFiles.name, CHECKED_STATUSES_FACTS_FILE),
          ),
        )
        .where(
          and(
            eq(scans.tenantId, tenantId),
            eq(scans.repoId, current.repoId),
            ne(scans.id, scanId),
            eq(scans.status, "succeeded"),
            eq(scans.skill, SCAN_RECORDS_PROFILE_SKILL),
            isNotNull(scans.commitSha),
          ),
        )
        .orderBy(desc(scans.createdAt), desc(scans.id))
        .limit(CHECKED_STATUSES_SCANS_MAX);
      return rows.flatMap(({ commit, ...row }) => (commit === null ? [] : [{ ...row, commit }]));
    },
    catch: toDbError,
  });
