import { Effect } from "effect";
import type { ScanUsage } from "@repo/contracts/elise";
import { NotFound, type Conflict, type DbError } from "#/lib/effect-query";
import type { TenantDbType } from "#/lib/db-connection";
import type { ScanStatus } from "#/schemas";
import { settleScanSvc } from "#/modules/scan-settlement";
import { scanReads, stopScanEffect, stoppedUsageEffect } from "#/modules/scan-ledger";

export const stopScanSvc = (
  db: TenantDbType,
  accountId: string,
  scanId: string,
  now: Date,
  teardown: (scanId: string) => Promise<ScanUsage | null>,
  masterKey?: string,
): Effect.Effect<ScanStatus, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    yield* stopScanEffect(db, accountId, scanId, now);
    const stopped = yield* scanReads(db, masterKey).get(accountId, scanId);
    if (!stopped) return yield* new NotFound({ message: "Scan not found" });
    if (stopped.runner) return stopped;
    const usage = yield* Effect.promise(() =>
      teardown(scanId).catch((cause: unknown) => {
        console.error(`stop scan ${scanId}: the sandbox was not torn down`, cause);
        return null;
      }),
    );
    if (usage) yield* stoppedUsageEffect(db, accountId, scanId, usage);
    yield* settleScanSvc(db, { accountId, scanId, source: { by: "stop" }, usage });
    return (yield* scanReads(db, masterKey).get(accountId, scanId)) ?? stopped;
  });
