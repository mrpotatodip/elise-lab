import { and, count, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { scanRepos } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { Conflict } from "#/lib/effect-query";
import type { RepoPlaces } from "#/modules/scan-ledger/types";

export const requireRepoPlace = (db: Pick<AppDbType, "select">, accountId: string, places: RepoPlaces) =>
  db
    .select({ total: count() })
    .from(scanRepos)
    .where(and(eq(scanRepos.tenantId, accountId), isNull(scanRepos.removedAt)))
    .then(([row]) => {
      if (row.total >= places.limit) throw new Conflict(places.refusal);
      return row.total;
    });

export const restoreRemovedRepo = (
  db: Pick<AppDbType, "update">,
  accountId: string,
  repoWhere: SQL | undefined,
  places: RepoPlaces,
): Promise<string | null> => {
  const live = sql`(select count(*) from scan_repos where tenant_id = ${accountId} and removed_at is null) < ${places.limit}`;
  return db
    .update(scanRepos)
    .set({ removedAt: null, projectId: null, projectRole: null })
    .where(and(repoWhere, isNotNull(scanRepos.removedAt), live))
    .returning({ id: scanRepos.id })
    .then(([row]) => row?.id ?? null);
};
