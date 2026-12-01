import { Effect } from "effect";
import { NotFound, toExternalError, type DbError } from "#/lib/effect-query";
import type { ScanStatus } from "#/schemas";
import { failureCodeOf, type ScanReads } from "#/modules/scan-ledger";
import { isLiveScanState } from "#/modules/scan-lifecycle";
import type { DetailScanEnv } from "#/modules/scans/types";

// -----
// Neon says where the scan is. If the scan looks active
// but its workflow already died, the answer is failed:
// the workflow cannot write that itself.
// -----
export const detailScanSvc = (
  env: DetailScanEnv,
  repo: ScanReads,
  accountId: string,
  scanId: string,
): Effect.Effect<ScanStatus, NotFound | DbError> =>
  Effect.gen(function* () {
    const status = yield* repo.get(accountId, scanId);
    if (!status) return yield* new NotFound({ message: "Scan not found" });
    if (!isLiveScanState(status.status)) return status;

    const instance = yield* Effect.tryPromise({
      try: () => env.SCAN_WORKFLOW_FULL.get(scanId).then((workflow) => workflow.status()),
      catch: toExternalError,
    }).pipe(Effect.orElseSucceed(() => null));
    if (instance && (instance.status === "errored" || instance.status === "terminated")) {
      const error = status.error ?? instance.error?.message ?? `workflow ${instance.status}`;
      return { ...status, status: "failed" as const, step: null, error, failureCode: failureCodeOf(error) };
    }
    return status;
  });
