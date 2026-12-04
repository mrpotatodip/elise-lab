import { eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import type { SubscriptionStatusValue } from "@repo/contracts/elise";
import { platformFreeSettings, scans, tenantSubscriptions } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import { finishedScanSql } from "./finished-scan-sql";

export const freeAlertSentAtEffect = (db: AppDbType): Effect.Effect<Date | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [found] = await db.select({ sentAt: platformFreeSettings.alertSentAt }).from(platformFreeSettings);
      return found?.sentAt ?? null;
    },
    catch: toDbError,
  });

export const finishedAccountsEffect = (
  db: AppDbType,
): Effect.Effect<{ tenantId: string; status: SubscriptionStatusValue | null }[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .selectDistinct({ tenantId: scans.tenantId, status: tenantSubscriptions.status })
        .from(scans)
        .leftJoin(tenantSubscriptions, eq(tenantSubscriptions.tenantId, scans.tenantId))
        .where(finishedScanSql()),
    catch: toDbError,
  });

export const claimFreeAlertEffect = (db: AppDbType, now: Date): Effect.Effect<boolean, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const claimed = await db
        .update(platformFreeSettings)
        .set({ alertSentAt: now })
        .where(isNull(platformFreeSettings.alertSentAt))
        .returning({ id: platformFreeSettings.id });
      return claimed.length > 0;
    },
    catch: toDbError,
  });

export const releaseFreeAlertEffect = (db: AppDbType): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () => db.update(platformFreeSettings).set({ alertSentAt: null }),
    catch: toDbError,
  }).pipe(Effect.asVoid);
