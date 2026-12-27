import { Effect } from "effect";
import {
  Conflict,
  Invalid,
  NotFound,
  type DbError,
  type ExternalError,
  type Forbidden,
  type RateLimited,
} from "#/lib/effect-query";
import type { TenantEffect } from "#/lib/tenant-effect";
import { ScanOptionsSchema } from "#/schemas";
import { JOB_OPTIONS_UNREADABLE, RESUME_RUNNER_GONE_MESSAGE } from "#/modules/scans/constants";
import {
  abandonScanSvc,
  queueScanSvc,
  requireFreeStarterEffect,
  spendStartingTrialEffect,
  startScanSvc,
} from "./create-scan-svc";
import type { ScanStart } from "#/modules/scan-ledger";
import type { ScanQueued } from "#/modules/scans/schemas";
import type { SubmitScanDeps } from "#/modules/scans/types";
import { resumeRefusalOf } from "#/modules/scans/utils";
import type { Bindings } from "#/types/variables";

export const submitResumeSvc = (
  env: Bindings,
  tenant: TenantEffect,
  deps: SubmitScanDeps,
  accountId: string,
  scanId: string,
  actorUserId?: string,
  start?: ScanStart,
): Effect.Effect<ScanQueued, Invalid | RateLimited | Conflict | Forbidden | NotFound | DbError | ExternalError> =>
  tenant((db) =>
    Effect.gen(function* () {
      yield* requireFreeStarterEffect(env, db, yield* deps.monthSpend(db, accountId), accountId, actorUserId);
      const repo = deps.scanRepo(env, db);
      const source = yield* repo.resumeSource(accountId, scanId);
      if (source === null) return yield* new NotFound({ message: "Scan not found" });
      const refusal = resumeRefusalOf(source);
      if (refusal?.kind === "conflict") return yield* new Conflict({ message: refusal.message });
      if (refusal) return yield* new Invalid({ message: refusal.message });
      if (source.job === null) return yield* new Invalid({ message: JOB_OPTIONS_UNREADABLE });
      const runnerId = source.job.runnerId;
      const options = yield* Effect.try(() => ScanOptionsSchema.parse(JSON.parse(source.job?.optionsJson ?? ""))).pipe(
        Effect.mapError(() => new Invalid({ message: JOB_OPTIONS_UNREADABLE })),
      );
      const ownedSourcesOf = (id: string) => deps.connectedRunnerSources(db, accountId, id, actorUserId);
      const sources = yield* ownedSourcesOf(runnerId);
      if (sources === null) return yield* new Invalid({ message: RESUME_RUNNER_GONE_MESSAGE });
      const spend = yield* spendStartingTrialEffect(env, db, deps, accountId, runnerId);
      return yield* queueScanSvc(
        env,
        repo,
        accountId,
        {
          repo: source.repoUrl,
          provider: source.provider,
          model: options.ownModel ? undefined : options.model,
          max_budget_usd: source.maxBudgetUsd,
          runner_id: runnerId,
          ref: source.ref ?? undefined,
          scope_paths: options.scopePaths,
          fix_check_of: source.fixCheckOf ?? undefined,
          fix_check_findings: options.fixCheckFindings,
          check_again: options.checkAgain,
        },
        spend,
        (newScanId, holdUsd) => deps.holdCredit(db, accountId, newScanId, holdUsd),
        ownedSourcesOf,
        undefined,
        actorUserId,
        scanId,
        undefined,
        start,
      );
    }),
  ).pipe(
    Effect.flatMap((queued) =>
      startScanSvc(env, queued, (error) =>
        tenant((db) =>
          abandonScanSvc(deps.scanRepo(env, db), queued, error, (id) => deps.releaseCredit(db, accountId, id)),
        ).pipe(Effect.ignore),
      ),
    ),
  );
