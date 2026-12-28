import { and, eq, exists, isNotNull, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";
import {
  tenantRunners,
  tenantSourceAppInstalls,
  tenantSourcePullScans,
  tenantSourcePulls,
  tenantSourceRepoChecks,
} from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import type { OpenPull, PullKey, PullRecheck } from "#/modules/source-app/types";
import { knownColumns, knownOf } from "./known-pull-queries";

const checkedAtOf = { base: tenantSourcePulls.baseCheckedAt, status: tenantSourcePulls.statusCheckedAt };

const wantedBy = (db: AppDbType, recheck: PullRecheck) =>
  recheck === "base"
    ? and(eq(tenantSourcePulls.draft, false), eq(tenantSourcePulls.sameRepo, true))
    : exists(
        db
          .select({ id: tenantSourcePullScans.id })
          .from(tenantSourcePullScans)
          .where(
            and(
              eq(tenantSourcePullScans.tenantId, tenantSourcePulls.tenantId),
              eq(tenantSourcePullScans.installId, tenantSourcePulls.installId),
              eq(tenantSourcePullScans.repo, tenantSourcePulls.repo),
              eq(tenantSourcePullScans.prNumber, tenantSourcePulls.prNumber),
              isNotNull(tenantSourcePullScans.scanId),
            ),
          ),
      );

export const pullsInTurnEffect = (
  db: AppDbType,
  recheck: PullRecheck,
  limit: number,
): Effect.Effect<OpenPull[], DbError> =>
  Effect.tryPromise({
    try: () => {
      const checkedAt = checkedAtOf[recheck];
      const ranked = db
        .select({
          ...knownColumns,
          updatedAt: tenantSourcePulls.updatedAt,
          checkedAt: sql<Date | null>`${checkedAt}`.as("checked_at"),
          turn: sql<number>`row_number() over (partition by ${tenantSourcePulls.tenantId} order by ${checkedAt} asc nulls first, ${tenantSourcePulls.id})`.as(
            "turn",
          ),
        })
        .from(tenantSourcePulls)
        .innerJoin(
          tenantSourceRepoChecks,
          and(
            eq(tenantSourceRepoChecks.tenantId, tenantSourcePulls.tenantId),
            eq(tenantSourceRepoChecks.installId, tenantSourcePulls.installId),
            eq(tenantSourceRepoChecks.repo, tenantSourcePulls.repo),
          ),
        )
        .innerJoin(tenantRunners, eq(tenantRunners.id, tenantSourceRepoChecks.runnerId))
        .innerJoin(
          tenantSourceAppInstalls,
          and(
            eq(tenantSourceAppInstalls.tenantId, tenantSourcePulls.tenantId),
            eq(tenantSourceAppInstalls.installId, tenantSourcePulls.installId),
          ),
        )
        .where(
          and(
            eq(tenantSourcePulls.closed, false),
            eq(tenantSourceRepoChecks.enabled, true),
            isNull(tenantRunners.revokedAt),
            isNull(tenantSourceAppInstalls.uninstalledAt),
            wantedBy(db, recheck),
          ),
        )
        .as("ranked");
      return db
        .select()
        .from(ranked)
        .orderBy(ranked.turn, sql`${ranked.checkedAt} asc nulls first`)
        .limit(limit);
    },
    catch: toDbError,
  });

export const markPullCheckedEffect = (
  db: AppDbType,
  key: PullKey,
  recheck: PullRecheck,
  now: Date,
): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(tenantSourcePulls)
        .set(recheck === "base" ? { baseCheckedAt: now } : { statusCheckedAt: now })
        .where(knownOf(key)),
    catch: toDbError,
  }).pipe(Effect.asVoid);
