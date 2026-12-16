import { and, eq, gte, notExists, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { FreeScans } from "@repo/contracts/elise";
import { finishedScanSql, platformFreeSettings, scans, tenantSubscriptions } from "@repo/db-elise/schema";
import type { AppDbType, TenantDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { freeScansOf, freeWindowOf, isOnFree } from "#/modules/billing/utils";
import type { FreeSwitch, FreeUse } from "#/modules/billing/types";
import { liveScansSql } from "#/modules/scan-lifecycle";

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
      const { dayStart } = freeWindowOf(now);
      const [found] = await db
        .select({
          dayScans: sql<number>`(count(*) filter (where ${finishedScanSql()} or ${liveScansSql(now.getTime())}))::int`,
        })
        .from(scans)
        .where(and(eq(scans.tenantId, tenantId), gte(scans.createdAt, dayStart)));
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

export const freeScansEffect = (db: AppDbType, tenantId: string, now: Date): Effect.Effect<FreeScans, DbError> =>
  freeUseEffect(db, tenantId, now).pipe(Effect.map((use) => freeScansOf(use, now)));
