import { and, count, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { FREE_LIMIT_CODES, FREE_REPOS_MAX, REPO_LIMIT_PER_TENANT } from "@repo/contracts/elise";
import { scanRepos } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";

export const REPO_LIMIT_MESSAGE = `An account can have at most ${REPO_LIMIT_PER_TENANT} repos`;
export const FREE_REPO_LIMIT_MESSAGE = `Free holds ${FREE_REPOS_MAX} Repo, and an Upload app counts. Remove the one you have to add another.`;

export const repoPlacesOf = (onFree: boolean) =>
  onFree
    ? { limit: FREE_REPOS_MAX, refusal: { message: FREE_REPO_LIMIT_MESSAGE, code: FREE_LIMIT_CODES.repo } }
    : { limit: REPO_LIMIT_PER_TENANT, refusal: { message: REPO_LIMIT_MESSAGE } };

export type RepoPlaces = ReturnType<typeof repoPlacesOf>;

export const listedRepoCount = (db: Pick<AppDbType, "select">, accountId: string) =>
  db
    .select({ total: count() })
    .from(scanRepos)
    .where(and(eq(scanRepos.tenantId, accountId), isNull(scanRepos.removedAt)))
    .then(([row]) => row.total);

export const restoreRemovedRepo = async (
  db: Pick<AppDbType, "update">,
  accountId: string,
  repoWhere: SQL | undefined,
  places: RepoPlaces,
): Promise<string | null> => {
  const live = sql`(select count(*) from scan_repos where tenant_id = ${accountId} and removed_at is null) < ${places.limit}`;
  const [row] = await db
    .update(scanRepos)
    .set({ removedAt: null, projectId: null })
    .where(and(repoWhere, isNotNull(scanRepos.removedAt), live))
    .returning({ id: scanRepos.id });
  return row?.id ?? null;
};
