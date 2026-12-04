import { and, eq, gte, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { FreeScans } from "@repo/contracts/elise";
import { scans } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { freeScansOf, freeWindowOf } from "#/modules/billing/utils";
import type { FreeUse } from "#/modules/billing/types";
import { liveScansSql } from "#/modules/scan-lifecycle";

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
