import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import type { ScanStateValue } from "@repo/contracts/elise";
import { scans } from "@repo/db-elise";
import type { AppDbType } from "#/lib/db-connection";
import { toDbError, type DbError } from "#/lib/effect-query";

export const storedStatusEffect = (
  db: AppDbType,
  accountId: string,
  scanId: string,
): Effect.Effect<ScanStateValue | null, DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({ status: scans.status })
        .from(scans)
        .where(and(eq(scans.id, scanId), eq(scans.tenantId, accountId))),
    catch: toDbError,
  }).pipe(Effect.map(([row]) => row?.status ?? null));
