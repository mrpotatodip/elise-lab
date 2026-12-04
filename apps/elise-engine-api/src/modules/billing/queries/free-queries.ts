import { and, eq, gte, isNotNull, isNull, notExists, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { FreeKeep, FreePickBody, FreeScans } from "@repo/contracts/elise";
import {
  platformFreeSettings,
  scanRepos,
  scans,
  tenantRunners,
  tenants,
  tenantSubscriptions,
} from "@repo/db-elise/schema";
import type { AppDbType, TenantDbType } from "#/lib/db-connection";
import { NotFound, toDbError, type DbError } from "#/lib/effect-query";
import { BILLING_FREE_PICK_REPO_NOT_FOUND, BILLING_FREE_PICK_RUNNER_NOT_FOUND } from "#/modules/billing/constants";
import { freeKeepOf, freeScansOf, freeWindowOf, isOnFree } from "#/modules/billing/utils";
import type { FreeHeld, FreeSwitch, FreeUse } from "#/modules/billing/types";
import { liveScansSql } from "#/modules/scan-lifecycle";
import { finishedScanSql } from "./finished-scan-sql";

export const readOnFree = (db: Pick<AppDbType, "select">, env: FreeSwitch, tenantId: string): Promise<boolean> => {
  if (!isOnFree(env, null)) return Promise.resolve(false);
  return db
    .select({ status: tenantSubscriptions.status })
    .from(tenantSubscriptions)
    .where(eq(tenantSubscriptions.tenantId, tenantId))
    .then(([subscription]) => isOnFree(env, subscription ?? null));
};

export const lockFreePlacesEffect = (
  db: Pick<TenantDbType, "execute">,
  tenantId: string,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.execute(sql`select pg_advisory_xact_lock(hashtext(${`free-places:${tenantId}`}))`),
    catch: toDbError,
  }).pipe(Effect.asVoid);

export const holdFreePlacesEffect = (
  db: Pick<AppDbType, "select"> & Pick<TenantDbType, "execute">,
  env: FreeSwitch,
  tenantId: string,
): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({ try: () => readOnFree(db, env, tenantId), catch: toDbError }).pipe(
    Effect.tap((onFree) => (onFree ? lockFreePlacesEffect(db, tenantId) : Effect.void)),
  );

const pauseHoldEffect = (db: AppDbType, tenantId: string) =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ id: platformFreeSettings.id })
        .from(platformFreeSettings)
        .where(
          and(
            eq(platformFreeSettings.paused, true),
            notExists(
              db
                .select({ id: scans.id })
                .from(scans)
                .where(and(eq(scans.tenantId, tenantId), finishedScanSql())),
            ),
            notExists(
              db
                .select({ tenantId: tenantSubscriptions.tenantId })
                .from(tenantSubscriptions)
                .where(and(eq(tenantSubscriptions.tenantId, tenantId), eq(tenantSubscriptions.status, "canceled"))),
            ),
          ),
        ),
    catch: toDbError,
  });

const scanCountsEffect = (db: AppDbType, tenantId: string, now: Date) =>
  Effect.tryPromise({
    try: async () => {
      const { monthStart, dayStart } = freeWindowOf(now);
      const [found] = await db
        .select({
          monthScans: sql<number>`(count(*) filter (where ${eq(scans.status, "succeeded")} or ${liveScansSql(now.getTime())}))::int`,
          startsToday: sql<number>`(count(*) filter (where ${gte(scans.createdAt, dayStart)}))::int`,
        })
        .from(scans)
        .where(and(eq(scans.tenantId, tenantId), gte(scans.createdAt, monthStart)));
      return found;
    },
    catch: toDbError,
  });

export const freeUseEffect = (db: AppDbType, tenantId: string, now: Date): Effect.Effect<FreeUse, DbError> =>
  Effect.gen(function* () {
    const counts = yield* scanCountsEffect(db, tenantId, now);
    const holds = yield* pauseHoldEffect(db, tenantId);
    return { ...counts, heldByPause: holds.length > 0 };
  });

const freeHeldEffect = (db: AppDbType, tenantId: string): Effect.Effect<FreeHeld, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [picked] = await db
        .select({ repoId: tenants.freeRepoId, runnerId: tenants.freeRunnerId })
        .from(tenants)
        .where(eq(tenants.id, tenantId));
      const repos = await db
        .select({ id: scanRepos.id })
        .from(scanRepos)
        .where(and(eq(scanRepos.tenantId, tenantId), isNull(scanRepos.removedAt)));
      const runners = await db
        .select({ id: tenantRunners.id })
        .from(tenantRunners)
        .where(
          and(
            eq(tenantRunners.tenantId, tenantId),
            isNull(tenantRunners.revokedAt),
            isNotNull(tenantRunners.tokenHash),
          ),
        );
      return {
        repoIds: repos.map((repo) => repo.id),
        runnerIds: runners.map((runner) => runner.id),
        pickedRepoId: picked?.repoId ?? null,
        pickedRunnerId: picked?.runnerId ?? null,
      };
    },
    catch: toDbError,
  });

export const freeKeepEffect = (db: AppDbType, tenantId: string): Effect.Effect<FreeKeep, DbError> =>
  freeHeldEffect(db, tenantId).pipe(Effect.map(freeKeepOf));

export const saveFreePickEffect = (
  db: AppDbType,
  tenantId: string,
  pick: FreePickBody,
): Effect.Effect<FreeKeep, NotFound | DbError> =>
  Effect.gen(function* () {
    const held = yield* freeHeldEffect(db, tenantId);
    if (pick.repoId !== undefined && !held.repoIds.includes(pick.repoId))
      return yield* new NotFound({ message: BILLING_FREE_PICK_REPO_NOT_FOUND });
    if (pick.runnerId !== undefined && !held.runnerIds.includes(pick.runnerId))
      return yield* new NotFound({ message: BILLING_FREE_PICK_RUNNER_NOT_FOUND });
    yield* Effect.tryPromise({
      try: () =>
        db
          .update(tenants)
          .set({ freeRepoId: pick.repoId, freeRunnerId: pick.runnerId })
          .where(eq(tenants.id, tenantId)),
      catch: toDbError,
    });
    return freeKeepOf({
      ...held,
      pickedRepoId: pick.repoId ?? held.pickedRepoId,
      pickedRunnerId: pick.runnerId ?? held.pickedRunnerId,
    });
  });

export const freeScansEffect = (db: AppDbType, tenantId: string, now: Date): Effect.Effect<FreeScans, DbError> =>
  Effect.gen(function* () {
    const use = yield* freeUseEffect(db, tenantId, now);
    return freeScansOf(use, now, yield* freeKeepEffect(db, tenantId));
  });
