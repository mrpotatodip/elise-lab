import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { Effect } from "effect";
import { runEffect } from "#/lib/effect-query";
import { dbConnect } from "#/lib/db-connection";
import { log, withLogScope } from "#/lib/log";
import type { ScanParams } from "#/schemas";
import { realAppDeps } from "#/lib/app-deps";
import { handoverFilesSvc } from "#/modules/decided-problems";
import { previousMapFilesSvc, r2TextStore } from "#/modules/previous-map";
import { detectDuplicateSignalsSvc } from "#/modules/signals";
import { reportPullStatus } from "#/modules/source-app/lib";
import { findSealedKeyEffect } from "#/modules/anthropic-key";
import { sealerEffect } from "#/modules/sealed-data";
import { runnerSandbox } from "#/modules/runners/lib";
import { neonScanRepo } from "#/modules/scan-ledger";
import { recordScanSvc } from "#/modules/scan-records";
import { SCAN_PHASES_ORDER } from "#/modules/scan-phases";
import { keepTraceBatchSvc } from "#/modules/scan-trace/handlers";
import type { Bindings } from "#/types/variables";
import { loggedSteps } from "./logged-steps";
import { maxPollsOf } from "./max-polls";
import { runScan } from "./run-scan";
import { settleScanCredit } from "./settle-scan-credit";

export class FullScanWorkflow extends WorkflowEntrypoint<Bindings, ScanParams> {
  run(event: WorkflowEvent<ScanParams>, step: WorkflowStep) {
    const send = realAppDeps.logSender(this.env);
    const ids = { scanId: event.payload.scanId, accountId: event.payload.accountId };
    return withLogScope(send, null, null, () =>
      this.#scan(event, loggedSteps(step, send)).catch((cause: unknown) => {
        // SAFETY: only the class name is read, and the cause is thrown on unchanged.
        const errorName = (cause as Error | undefined)?.name;
        log.error("scan workflow failed", { ...ids, errorName });
        throw cause;
      }),
    );
  }

  async #scan(event: WorkflowEvent<ScanParams>, step: Pick<WorkflowStep, "do" | "sleep">) {
    return runScan(
      {
        maxPolls: maxPollsOf(event.payload.runnerId),
        phases: event.payload.runnerId ? undefined : SCAN_PHASES_ORDER,
        sandbox: event.payload.runnerId
          ? runnerSandbox(
              dbConnect(this.env.DATABASE_URL),
              event.payload,
              event.payload.runnerId,
              (tokenHash) => realAppDeps.runnerMailbox(this.env, tokenHash),
              undefined,
              this.env.DATA_MASTER_KEY,
            )
          : this.env.SANDBOX_FULL.getByName(event.payload.scanId),
        ledger: neonScanRepo(dbConnect(this.env.DATABASE_URL), this.env.DATA_MASTER_KEY),
        reports: this.env.REPORTS,
        sealerFor: (accountId) =>
          runEffect(sealerEffect(dbConnect(this.env.DATABASE_URL), this.env.DATA_MASTER_KEY, accountId)),
        sealedKeyFor: (accountId) => runEffect(findSealedKeyEffect(dbConnect(this.env.DATABASE_URL), accountId)),
        handoverFiles: (params) => {
          const db = dbConnect(this.env.DATABASE_URL);
          return runEffect(
            Effect.all([
              handoverFilesSvc(db, params.accountId, params.repo, params.ref, this.env.DATA_MASTER_KEY),
              previousMapFilesSvc(
                db,
                r2TextStore(this.env.REPORTS),
                params.accountId,
                params.repo,
                params.ref,
                this.env.DATA_MASTER_KEY,
              ),
            ]).pipe(Effect.map((lists) => lists.flat())),
          );
        },
        recordScan: (params, status, error, usage) => runEffect(recordScanSvc(this.env, params, status, error, usage)),
        saveTrace: (params, body) =>
          runEffect(keepTraceBatchSvc(dbConnect(this.env.DATABASE_URL), params.accountId, params.scanId, body)),
        detectSignals: (params) =>
          runEffect(
            detectDuplicateSignalsSvc(
              dbConnect(this.env.DATABASE_URL),
              realAppDeps.typesafe(this.env),
              params.accountId,
              params.scanId,
              this.env.DATA_MASTER_KEY,
            ),
          ),
        reportPullStatus: (params) => reportPullStatus(this.env, params.accountId, params.scanId),
        settleCredit: (params, status, usage) => settleScanCredit(this.env, params, status, usage),
      },
      event.payload,
      step,
    );
  }
}
