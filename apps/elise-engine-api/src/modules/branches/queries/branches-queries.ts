import { and, asc, count, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { Effect } from "effect";
import { REPO_BRANCH_LIMIT } from "@repo/contracts/elise";
import { scanRepoBranches, scanRepos, scans } from "@repo/db-elise/schema";
import type { AppDbType, AppTxDbType } from "#/lib/db-connection";
import { Conflict, NotFound, toDbError, type DbError } from "#/lib/effect-query";
import { PG_UNIQUE_VIOLATION, pgErrorCode } from "#/lib/pg-error";
import { isCommitId } from "#/modules/branches/utils";

export const BRANCH_LIMIT_MESSAGE = `A repo can track at most ${REPO_BRANCH_LIMIT} branches`;

const limitMessageFor = (tracked: Iterable<string>): string =>
  `${BRANCH_LIMIT_MESSAGE}; it tracks ${[...tracked].toSorted().join(", ") || "none"}`;

export type BranchRef = { id: string; name: string };

export const findBranchEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  name: string,
): Effect.Effect<BranchRef | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ id: scanRepoBranches.id, name: scanRepoBranches.name })
        .from(scanRepoBranches)
        .where(
          and(
            eq(scanRepoBranches.tenantId, tenantId),
            eq(scanRepoBranches.repoId, repoId),
            eq(scanRepoBranches.name, name),
          ),
        ),
    catch: toDbError,
  }).pipe(Effect.map((rows) => rows[0] ?? null));

export const listBranchesEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
): Effect.Effect<BranchRef[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ id: scanRepoBranches.id, name: scanRepoBranches.name })
        .from(scanRepoBranches)
        .where(and(eq(scanRepoBranches.tenantId, tenantId), eq(scanRepoBranches.repoId, repoId)))
        .orderBy(asc(scanRepoBranches.createdAt), asc(scanRepoBranches.name)),
    catch: toDbError,
  });

export const findBranchesAtTipEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  commit: string,
): Effect.Effect<BranchRef[], DbError> =>
  Effect.tryPromise({
    try: async () => {
      const tips = await db
        .selectDistinctOn([scans.branchId], { branchId: scans.branchId, commitSha: scans.commitSha })
        .from(scans)
        .where(
          and(
            eq(scans.tenantId, tenantId),
            eq(scans.repoId, repoId),
            isNotNull(scans.branchId),
            eq(scans.status, "succeeded"),
          ),
        )
        .orderBy(scans.branchId, desc(scans.createdAt));
      const ids = tips.flatMap((tip) => (tip.commitSha === commit && tip.branchId !== null ? [tip.branchId] : []));
      if (ids.length === 0) return [];
      return db
        .select({ id: scanRepoBranches.id, name: scanRepoBranches.name })
        .from(scanRepoBranches)
        .where(
          and(
            eq(scanRepoBranches.tenantId, tenantId),
            eq(scanRepoBranches.repoId, repoId),
            inArray(scanRepoBranches.id, ids),
          ),
        )
        .orderBy(asc(scanRepoBranches.name));
    },
    catch: toDbError,
  });

export type ScanBranchOutcome = { id: string | null; reason: string | null; name?: string };

const resolveNamedScanBranchEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  scan: { name: string | null; ref: string | null },
): Effect.Effect<ScanBranchOutcome, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const { name, ref } = scan;
      if (!name) {
        return {
          id: null,
          reason: ref
            ? `"${ref}" is a tag or a commit, not a branch, so this scan has no History`
            : "the clone was not on a branch, so this scan has no History",
        };
      }
      const [repo] = await db
        .select({ defaultBranch: scanRepos.defaultBranch })
        .from(scanRepos)
        .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId)))
        .for("update");
      if (!repo) return { id: null, reason: null };
      if (ref === null && repo.defaultBranch !== name) {
        await db
          .update(scanRepos)
          .set({ defaultBranch: name })
          .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId)));
      }
      const [existing] = await db
        .select({ id: scanRepoBranches.id })
        .from(scanRepoBranches)
        .where(and(eq(scanRepoBranches.repoId, repoId), eq(scanRepoBranches.name, name)));
      if (existing) return { id: existing.id, reason: null };

      const [{ total }] = await db
        .select({ total: count() })
        .from(scanRepoBranches)
        .where(eq(scanRepoBranches.repoId, repoId));
      if (total >= REPO_BRANCH_LIMIT)
        return {
          id: null,
          reason: `the repo already tracks ${REPO_BRANCH_LIMIT} branches, so this scan has no History`,
        };
      const [created] = await db
        .insert(scanRepoBranches)
        .values({ tenantId, repoId, name })
        .onConflictDoNothing()
        .returning({ id: scanRepoBranches.id });
      if (created) return { id: created.id, reason: null };
      const [raced] = await db
        .select({ id: scanRepoBranches.id })
        .from(scanRepoBranches)
        .where(and(eq(scanRepoBranches.repoId, repoId), eq(scanRepoBranches.name, name)));
      return { id: raced?.id ?? null, reason: null };
    },
    catch: toDbError,
  });

export const resolveScanBranchEffect = (
  db: AppDbType,
  tenantId: string,
  repoId: string,
  scan: { name: string | null; ref: string | null },
): Effect.Effect<ScanBranchOutcome, DbError> =>
  Effect.gen(function* () {
    if (scan.name || !scan.ref || !isCommitId(scan.ref))
      return yield* resolveNamedScanBranchEffect(db, tenantId, repoId, scan);
    const atTip = yield* findBranchesAtTipEffect(db, tenantId, repoId, scan.ref.toLowerCase());
    if (atTip.length === 1) return { id: atTip[0].id, name: atTip[0].name, reason: null };
    if (atTip.length === 0)
      return { id: null, reason: "this commit is not the latest of a tracked branch, so this scan has no History" };
    return {
      id: null,
      reason: `this commit is the latest of ${atTip.length} tracked branches (${atTip.map((branch) => branch.name).join(", ")}), so this scan has no History`,
    };
  });

export const addBranchesTx = async (
  tx: AppDbType,
  tenantId: string,
  repoId: string,
  names: string[],
): Promise<BranchRef[]> => {
  const [repo] = await tx
    .select({ id: scanRepos.id })
    .from(scanRepos)
    .where(and(eq(scanRepos.tenantId, tenantId), eq(scanRepos.id, repoId)))
    .for("update");
  if (!repo) throw new NotFound({ message: "Repo not found" });
  const have = await tx
    .select({ name: scanRepoBranches.name })
    .from(scanRepoBranches)
    .where(eq(scanRepoBranches.repoId, repoId));
  const known = new Set(have.map((row) => row.name));
  const fresh = [...new Set(names)].filter((name) => !known.has(name));
  if (known.size + fresh.length > REPO_BRANCH_LIMIT) throw new Conflict({ message: limitMessageFor(known) });
  if (fresh.length > 0) await tx.insert(scanRepoBranches).values(fresh.map((name) => ({ tenantId, repoId, name })));
  return tx
    .select({ id: scanRepoBranches.id, name: scanRepoBranches.name })
    .from(scanRepoBranches)
    .where(eq(scanRepoBranches.repoId, repoId))
    .orderBy(asc(scanRepoBranches.createdAt), asc(scanRepoBranches.name));
};

export const classifyBranchFailure = (cause: unknown): Conflict | NotFound | DbError =>
  cause instanceof NotFound || cause instanceof Conflict
    ? cause
    : pgErrorCode(cause) === PG_UNIQUE_VIOLATION
      ? new Conflict({ message: BRANCH_LIMIT_MESSAGE })
      : toDbError(cause);

export const addBranchesEffect = (
  db: AppTxDbType,
  tenantId: string,
  repoId: string,
  names: string[],
): Effect.Effect<BranchRef[], Conflict | NotFound | DbError> =>
  Effect.tryPromise({
    try: () => db.transaction((tx) => addBranchesTx(tx, tenantId, repoId, names)),
    catch: classifyBranchFailure,
  });
