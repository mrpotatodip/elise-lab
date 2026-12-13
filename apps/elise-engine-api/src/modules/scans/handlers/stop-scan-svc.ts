import { Effect } from "effect";
import type { ScanUsage } from "@repo/contracts/elise";
import { NotFound, type Conflict, type DbError } from "#/lib/effect-query";
import { log } from "#/lib/log";
import type { ScanStatus } from "#/schemas";
import type { ScanRepo } from "#/modules/scan-ledger";
import type { SettleStopped } from "#/modules/scans/types";

export const stopScanSvc = (
  repo: Pick<ScanRepo, "stop" | "get" | "stoppedUsage" | "runnerTokenHash">,
  accountId: string,
  scanId: string,
  now: Date,
  teardown: (scanId: string) => Promise<ScanUsage | null>,
  settle: SettleStopped,
  leaveMailbox: (tokenHash: string) => Effect.Effect<void>,
): Effect.Effect<ScanStatus, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    yield* repo.stop(accountId, scanId, now);
    const stopped = yield* repo.get(accountId, scanId);
    if (!stopped) return yield* new NotFound({ message: "Scan not found" });
    if (stopped.runner) {
      const tokenHash = yield* repo.runnerTokenHash(accountId, stopped.runner.id);
      if (tokenHash !== null) yield* leaveMailbox(tokenHash);
      return stopped;
    }
    const usage = yield* Effect.promise(() =>
      teardown(scanId).catch((cause: unknown) => {
        log.error("stop scan: the sandbox was not torn down", { scanId, accountId, error: cause });
        return null;
      }),
    );
    if (usage) yield* repo.stoppedUsage(accountId, scanId, usage);
    yield* settle({ accountId, scanId, usage });
    return (yield* repo.get(accountId, scanId)) ?? stopped;
  });
