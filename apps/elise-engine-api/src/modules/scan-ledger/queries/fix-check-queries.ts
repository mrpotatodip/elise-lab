import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { scans } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";
import type { FixCheckSource } from "#/modules/scan-ledger/types";

export const fixCheckSourceEffect = (
  db: AppDbType,
  accountId: string,
  scanId: string,
): Effect.Effect<FixCheckSource | null, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [row] = await db
        .select({
          repoId: scans.repoId,
          status: scans.status,
          skill: scans.skill,
          branchId: scans.branchId,
          untrackedReason: scans.untrackedReason,
          fixCheckOf: scans.fixCheckOf,
        })
        .from(scans)
        .where(and(eq(scans.tenantId, accountId), eq(scans.id, scanId)));
      return row ?? null;
    },
    catch: toDbError,
  });
