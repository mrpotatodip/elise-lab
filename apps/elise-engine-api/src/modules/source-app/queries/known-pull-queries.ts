import { and, desc, eq } from "drizzle-orm";
import { Effect } from "effect";
import type { ScanStateValue } from "@repo/contracts/elise";
import { scans, tenantSourcePullScans, tenantSourcePulls } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import type { KnownPull, OpenPull, PullKey } from "#/modules/source-app/types";

const knownOf = (key: PullKey) =>
  and(
    eq(tenantSourcePulls.tenantId, key.tenantId),
    eq(tenantSourcePulls.installId, key.installId),
    eq(tenantSourcePulls.repo, key.repo),
    eq(tenantSourcePulls.prNumber, key.prNumber),
  );

export const upsertKnownPullEffect = (db: AppDbType, pull: KnownPull): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .insert(tenantSourcePulls)
        .values(pull)
        .onConflictDoUpdate({
          target: [
            tenantSourcePulls.tenantId,
            tenantSourcePulls.installId,
            tenantSourcePulls.repo,
            tenantSourcePulls.prNumber,
          ],
          set: {
            headSha: pull.headSha,
            headRef: pull.headRef,
            baseRef: pull.baseRef,
            headRepo: pull.headRepo,
            sameRepo: pull.sameRepo,
            draft: pull.draft,
            closed: pull.closed,
            updatedAt: new Date(),
          },
        }),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const closeKnownPullEffect = (db: AppDbType, key: PullKey): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.update(tenantSourcePulls).set({ closed: true, updatedAt: new Date() }).where(knownOf(key)),
    catch: toDbError,
  }).pipe(Effect.asVoid);

const knownColumns = {
  tenantId: tenantSourcePulls.tenantId,
  installId: tenantSourcePulls.installId,
  repo: tenantSourcePulls.repo,
  prNumber: tenantSourcePulls.prNumber,
  headSha: tenantSourcePulls.headSha,
  headRef: tenantSourcePulls.headRef,
  baseRef: tenantSourcePulls.baseRef,
  headRepo: tenantSourcePulls.headRepo,
  sameRepo: tenantSourcePulls.sameRepo,
  draft: tenantSourcePulls.draft,
  closed: tenantSourcePulls.closed,
};

export const findKnownPullEffect = (db: AppDbType, key: PullKey): Effect.Effect<KnownPull | null, DbError> =>
  Effect.tryPromise({
    try: () => db.select(knownColumns).from(tenantSourcePulls).where(knownOf(key)),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row ?? null));

export const openKnownPullsEffect = (db: AppDbType): Effect.Effect<OpenPull[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ ...knownColumns, updatedAt: tenantSourcePulls.updatedAt })
        .from(tenantSourcePulls)
        .where(
          and(
            eq(tenantSourcePulls.closed, false),
            eq(tenantSourcePulls.draft, false),
            eq(tenantSourcePulls.sameRepo, true),
          ),
        ),
    catch: toDbError,
  });

export const setKnownBaseEffect = (db: AppDbType, key: PullKey, baseRef: string): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.update(tenantSourcePulls).set({ baseRef, updatedAt: new Date() }).where(knownOf(key)),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const newestPullScanEffect = (
  db: AppDbType,
  key: PullKey,
): Effect.Effect<{ scanId: string; status: ScanStateValue; headSha: string } | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ scanId: scans.id, status: scans.status, headSha: tenantSourcePullScans.headSha })
        .from(tenantSourcePullScans)
        .innerJoin(
          scans,
          and(eq(scans.id, tenantSourcePullScans.scanId), eq(scans.tenantId, tenantSourcePullScans.tenantId)),
        )
        .where(
          and(
            eq(tenantSourcePullScans.tenantId, key.tenantId),
            eq(tenantSourcePullScans.installId, key.installId),
            eq(tenantSourcePullScans.repo, key.repo),
            eq(tenantSourcePullScans.prNumber, key.prNumber),
          ),
        )
        .orderBy(desc(tenantSourcePullScans.createdAt), desc(tenantSourcePullScans.id))
        .limit(1),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row ?? null));

export const dropHeadClaimsEffect = (
  db: AppDbType,
  key: PullKey,
  head: { headSha: string; baseRef: string },
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .delete(tenantSourcePullScans)
        .where(
          and(
            eq(tenantSourcePullScans.tenantId, key.tenantId),
            eq(tenantSourcePullScans.installId, key.installId),
            eq(tenantSourcePullScans.repo, key.repo),
            eq(tenantSourcePullScans.prNumber, key.prNumber),
            eq(tenantSourcePullScans.headSha, head.headSha),
            eq(tenantSourcePullScans.baseRef, head.baseRef),
          ),
        ),
    catch: toDbError,
  }).pipe(Effect.asVoid);
