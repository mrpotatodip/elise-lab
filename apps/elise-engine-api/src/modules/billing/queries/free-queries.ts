import { and, eq, gte, notExists, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { FreeScans } from "@repo/contracts/elise";
import { platformFreeSettings, scans } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { freeScansOf, freeWindowOf } from "#/modules/billing/utils";
import type { FreeUse } from "#/modules/billing/types";
import { liveScansSql } from "#/modules/scan-lifecycle";
import { finishedScanSql } from "./finished-scan-sql";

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

export const freeScansEffect = (db: AppDbType, tenantId: string, now: Date): Effect.Effect<FreeScans, DbError> =>
  freeUseEffect(db, tenantId, now).pipe(Effect.map((use) => freeScansOf(use, now)));
