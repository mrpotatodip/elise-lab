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

// -----
// The tracked branches of a repo whose latest commit is this one:
// the commit of the newest succeeded scan of the branch, the
// same commit the repo page shows as its latest.
// -----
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

// -----
// The branch a finished scan belongs to, or no branch and the
// reason. The clone reported the name it read as a branch (git's
// own answer for a plain clone, or the ref when it was fetched as
// a branch), or no name for a tag, a commit or a detached HEAD.
// A scan that read a real branch tracks it when the repo has a free
// slot: a name is only tracked after a scan of it worked, so a typo
// or a tag cannot use a slot. A scan with no ref also moves the
// repo's default pointer to the name git reported. Inside the
// record transaction the repo row stays locked from before the
// count to the commit, as in addBranchesTx, so the limit holds.
// -----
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

// -----
// A scan of a full commit id read no branch name, but when that
// commit is the latest of exactly one tracked branch it read the
// code that branch's History is about, so it is recorded there.
// An older commit, or a commit that is the latest of two branches
// (one History would have to be chosen), stays untracked, and the
// reason says which.
// -----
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

// -----
// Track these branches of a repo, inside a transaction. A name
// already tracked is left as it is. The repo row is locked while
// the rows are counted, so two requests cannot both pass the limit.
// Throws NotFound or Conflict to roll the transaction back.
// -----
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

// -----
// What a failed transaction means to the caller: the two
// domain refusals as they are, a lost race on the unique name
// as the limit, anything else as a database error.
// -----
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
