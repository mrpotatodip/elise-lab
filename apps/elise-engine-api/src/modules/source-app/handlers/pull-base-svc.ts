import { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import type { DbError } from "#/lib/effect-query";
import {
  SOURCE_BASE_RECHECK_LIMITS,
  SOURCE_PULL_PENDING_TEXT,
  SOURCE_PULL_UNSTARTED_RETRY_MS,
} from "#/modules/source-app/constants";
import { dropHeadClaimsEffect, findRepoCheckEffect, setKnownBaseEffect } from "#/modules/source-app/queries";
import type { OpenPull, PullScanRun, RecheckLimits } from "#/modules/source-app/types";
import { beginPullScanSvc, stopLiveScansSvc } from "./pull-request-svc";
import { recheckInTurnSvc } from "./recheck-in-turn-svc";

const recheckPullSvc = (run: PullScanRun, known: OpenPull) =>
  Effect.gen(function* () {
    const { tenant, gateway } = run;
    const { installId, repo, prNumber } = known;
    const check = yield* tenant((db) => findRepoCheckEffect(db, known.tenantId, installId, repo));
    if (check === null || !check.enabled) return;
    const current = yield* gateway.pullHead({ installId, repo, prNumber });
    if (current.headSha.toLowerCase() !== known.headSha.toLowerCase()) return;
    if (current.baseRef === known.baseRef) {
      if (run.now.getTime() - known.updatedAt.getTime() > SOURCE_PULL_UNSTARTED_RETRY_MS) return;
      const unstarted = { scanRepo: repo, headSha: known.headSha, headRef: known.headRef, baseRef: known.baseRef };
      yield* beginPullScanSvc(run, known, check, unstarted);
      return;
    }

    yield* gateway.setPullStatus({
      installId,
      repo,
      prNumber,
      sha: known.headSha,
      state: "pending",
      text: SOURCE_PULL_PENDING_TEXT,
    });
    const target = { headSha: known.headSha, headRef: known.headRef, baseRef: current.baseRef };
    yield* stopLiveScansSvc(run, known);
    yield* tenant((db) => dropHeadClaimsEffect(db, known, target));
    const started = yield* beginPullScanSvc(run, known, check, { scanRepo: repo, ...target });
    if (started !== null) yield* tenant((db) => setKnownBaseEffect(db, known, current.baseRef));
  });

export const recheckPullBasesSvc = (
  owner: AppDbType,
  runOf: (accountId: string) => PullScanRun,
  limits: RecheckLimits = SOURCE_BASE_RECHECK_LIMITS,
): Effect.Effect<void, DbError> =>
  recheckInTurnSvc(owner, "base", limits, (known) => recheckPullSvc(runOf(known.tenantId), known));
