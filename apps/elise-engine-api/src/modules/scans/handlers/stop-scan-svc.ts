import { Effect } from "effect";
import type { ScanUsage } from "@repo/contracts/elise";
import { NotFound, type Conflict, type DbError } from "#/lib/effect-query";
import type { ScanStatus } from "#/schemas";
import type { ScanRepo } from "#/modules/scan-ledger";

export type SettleStopped = (input: {
  accountId: string;
  scanId: string;
  usage: ScanUsage | null;
}) => Effect.Effect<unknown, DbError>;

export const stopScanSvc = (
  repo: Pick<ScanRepo, "stop" | "get" | "stoppedUsage">,
  accountId: string,
  scanId: string,
  now: Date,
  teardown: (scanId: string) => Promise<ScanUsage | null>,
  settle: SettleStopped,
): Effect.Effect<ScanStatus, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    yield* repo.stop(accountId, scanId, now);
    const stopped = yield* repo.get(accountId, scanId);
    if (!stopped) return yield* new NotFound({ message: "Scan not found" });
    if (stopped.runner) return stopped;
    const usage = yield* Effect.promise(() =>
      teardown(scanId).catch((cause: unknown) => {
        console.error(`stop scan ${scanId}: the sandbox was not torn down`, cause);
        return null;
      }),
    );
    if (usage) yield* repo.stoppedUsage(accountId, scanId, usage);
    yield* settle({ accountId, scanId, usage });
    return (yield* repo.get(accountId, scanId)) ?? stopped;
  });
