import { Effect } from "effect";
import type { DbError } from "#/lib/effect-query";
import { log } from "#/lib/log";
import { SOURCE_PULL_PENDING_TEXT } from "#/modules/source-app/constants";
import { dropHeadClaimsEffect, findRepoCheckEffect, setKnownBaseEffect } from "#/modules/source-app/queries";
import type { KnownPull, PullScanRun } from "#/modules/source-app/types";
import { beginPullScanSvc, stopLiveScansSvc } from "./pull-request-svc";

const restartOnNewBaseSvc = (run: PullScanRun, known: KnownPull) =>
  Effect.gen(function* () {
    const { tenant, gateway } = run;
    const { installId, repo, prNumber } = known;
    const check = yield* tenant((db) => findRepoCheckEffect(db, known.tenantId, installId, repo));
    if (check === null || !check.enabled) return;
    const current = yield* gateway.pullHead({ installId, repo, prNumber });
    if (current.baseRef === known.baseRef) return;
    if (current.headSha.toLowerCase() !== known.headSha.toLowerCase()) return;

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
  pulls: readonly KnownPull[],
  runOf: (accountId: string) => PullScanRun,
): Effect.Effect<void> =>
  Effect.forEach(
    pulls,
    (known) =>
      restartOnNewBaseSvc(runOf(known.tenantId), known).pipe(
        Effect.catchTags({
          DbError: (error: DbError) =>
            Effect.sync(() =>
              log.warn("source app: the base of a pull request was not checked", { accountId: known.tenantId, error }),
            ),
          ExternalError: (error) =>
            Effect.sync(() =>
              log.warn("source app: the base of a pull request was not checked", { accountId: known.tenantId, error }),
            ),
        }),
      ),
    { discard: true },
  );
