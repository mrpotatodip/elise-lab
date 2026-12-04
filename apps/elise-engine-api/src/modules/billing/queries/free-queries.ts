import { and, eq, gte, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { FreeScans } from "@repo/contracts/elise";
import { scans, tenantSubscriptions } from "@repo/db-elise/schema";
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

export const freeUseEffect = (db: AppDbType, tenantId: string, now: Date): Effect.Effect<FreeUse, DbError> =>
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

export const freeScansEffect = (db: AppDbType, tenantId: string, now: Date): Effect.Effect<FreeScans, DbError> =>
  freeUseEffect(db, tenantId, now).pipe(Effect.map((use) => freeScansOf(use, now)));
