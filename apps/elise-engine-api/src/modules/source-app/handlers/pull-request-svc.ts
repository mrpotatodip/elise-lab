import { Effect } from "effect";
import {
  SOURCE_REPO_CHECK_MAX_CAP_USD,
  SourcePullRequestEventSchema,
  TANSTACK_HOST,
  type SourcePullRequestEvent,
} from "@repo/contracts/elise";
import { Conflict, Forbidden, Invalid, RateLimited, type DbError, type ExternalError } from "#/lib/effect-query";
import { log } from "#/lib/log";
import { jobTakenSvc } from "#/modules/runners/handlers";
import type { ScanStart } from "#/modules/scan-ledger";
import { settleScanSvc } from "#/modules/scan-settlement";
import {
  abandonScanSvc,
  queueScanSvc,
  requireFreeStarterEffect,
  spendStartingTrialEffect,
  startScanSvc,
  stopScanSvc,
} from "#/modules/scans/handlers";
import {
  SOURCE_PULL_END_ACTIONS,
  SOURCE_PULL_FORK_STATUS_TEXT,
  SOURCE_PULL_NOT_STARTED_TEXT,
  SOURCE_PULL_PENDING_TEXT,
  SOURCE_PULL_START_ACTIONS,
  SOURCE_STATUS_TEXT_MAX,
} from "#/modules/source-app/constants";
import {
  attachPullScanEffect,
  claimedHeadsEffect,
  claimPullScanEffect,
  closeKnownPullEffect,
  dropHeadClaimsEffect,
  dropPullEffect,
  findKnownPullEffect,
  findRepoCheckEffect,
  upsertKnownPullEffect,
  livePullScanIdsEffect,
  releasePullClaimEffect,
} from "#/modules/source-app/queries";
import type {
  DiffTarget,
  PullKey,
  PullRequestRun,
  PullScanRun,
  RepoCheckRow,
  Started,
} from "#/modules/source-app/types";
import { writePullCardSvc } from "./pull-card-svc";

export const parsePullRequestEventSvc = (rawBody: string): Effect.Effect<SourcePullRequestEvent | null> =>
  Effect.try({
    try: () => SourcePullRequestEventSchema.parse(JSON.parse(rawBody)),
    catch: () => new Invalid({ message: "The event is not a pull request event" }),
  }).pipe(Effect.catchTag("Invalid", () => Effect.succeed(null)));

export const stopLiveScansSvc = (
  run: PullScanRun,
  key: PullKey,
  exceptClaimId?: string,
): Effect.Effect<void, DbError> =>
  Effect.gen(function* () {
    const { env, tenant, deps, mailboxOf, accountId, now } = run;
    for (const scanId of yield* tenant((db) => livePullScanIdsEffect(db, key, exceptClaimId))) {
      yield* tenant((db) =>
        stopScanSvc(
          deps.scanRepo(env, db),
          accountId,
          scanId,
          now,
          (id) => deps.teardownScan(env, id),
          (input) => settleScanSvc(db, { ...input, source: { by: "stop" } }),
          (tokenHash) => jobTakenSvc(mailboxOf(tokenHash), scanId),
        ).pipe(Effect.catchTags({ Conflict: () => Effect.void, NotFound: () => Effect.void })),
      );
    }
  });

const startDiffScanSvc = (
  run: PullScanRun,
  check: RepoCheckRow,
  target: DiffTarget,
  startedByUserId: string | undefined,
): Effect.Effect<Started, DbError | ExternalError> => {
  const { env, tenant, deps, accountId } = run;
  const start: ScanStart =
    startedByUserId === undefined ? { channel: "pull_request" } : { channel: "dashboard", userId: startedByUserId };
  return tenant((db) =>
    spendStartingTrialEffect(env, db, deps, accountId, check.runnerId).pipe(
      Effect.tap((spend) => requireFreeStarterEffect(env, db, spend, accountId, check.ownerUserId)),
      Effect.flatMap((spend) =>
        queueScanSvc(
          env,
          deps.scanRepo(env, db),
          accountId,
          {
            repo: `https://${TANSTACK_HOST}/@${target.scanRepo}`,
            provider: "tanstack",
            ref: target.headRef,
            runner_id: check.runnerId,
            max_budget_usd: Math.min(check.budgetCapUsd, SOURCE_REPO_CHECK_MAX_CAP_USD),
          },
          spend,
          (scanId, holdUsd) => deps.holdCredit(db, accountId, scanId, holdUsd),
          (runnerId) => deps.connectedRunnerSources(db, accountId, runnerId, check.ownerUserId),
          undefined,
          check.ownerUserId,
          undefined,
          { base: target.baseRef },
          start,
        ),
      ),
    ),
  ).pipe(
    Effect.flatMap((queued) =>
      startScanSvc(env, queued, (error) =>
        tenant((db) =>
          abandonScanSvc(deps.scanRepo(env, db), queued, error, (scanId) => deps.releaseCredit(db, accountId, scanId)),
        ).pipe(Effect.ignore),
      ),
    ),
    Effect.map((answer): Started => ({ scanId: answer.scanId })),
    Effect.catchTags({
      Invalid: (error: Invalid) => Effect.succeed({ refused: error.message }),
      RateLimited: (error: RateLimited) => Effect.succeed({ refused: error.message }),
      Conflict: (error: Conflict) => Effect.succeed({ refused: error.message }),
      Forbidden: (error: Forbidden) => Effect.succeed({ refused: error.message }),
    }),
  );
};

export const beginPullScanSvc = (
  run: PullScanRun,
  key: PullKey,
  check: RepoCheckRow,
  target: DiffTarget,
  startedByUserId?: string,
): Effect.Effect<Started | null, DbError | ExternalError> =>
  Effect.gen(function* () {
    const { tenant, gateway } = run;
    const claimId = yield* tenant((db) =>
      claimPullScanEffect(db, { ...key, headSha: target.headSha, baseRef: target.baseRef }, run.now),
    );
    if (claimId === null) return null;
    const release = tenant((db) => releasePullClaimEffect(db, claimId)).pipe(Effect.ignore);

    const started = yield* stopLiveScansSvc(run, key, claimId).pipe(
      Effect.andThen(startDiffScanSvc(run, check, target, startedByUserId)),
      Effect.tapError(() => release),
    );
    const status = (state: "pending" | "failure", text: string) =>
      gateway.setPullStatus({
        installId: key.installId,
        repo: key.repo,
        prNumber: key.prNumber,
        sha: target.headSha,
        state,
        text: text.slice(0, SOURCE_STATUS_TEXT_MAX),
      });
    const card = { installId: key.installId, repo: key.repo, prNumber: key.prNumber };
    if ("refused" in started) {
      const text = SOURCE_PULL_NOT_STARTED_TEXT;
      yield* status("failure", text).pipe(Effect.tapError(() => release));
      yield* writePullCardSvc(gateway, card, { state: "failure", text, introduced: null, scanId: null });
      return started;
    }
    yield* tenant((db) => attachPullScanEffect(db, claimId, started.scanId));
    const pending = SOURCE_PULL_PENDING_TEXT;
    yield* status("pending", pending).pipe(
      Effect.catchTag("ExternalError", (error) =>
        Effect.sync(() =>
          log.warn("source app: the pending status was not written", { scanId: started.scanId, error }),
        ),
      ),
    );
    yield* writePullCardSvc(gateway, card, {
      state: "pending",
      text: pending,
      introduced: null,
      scanId: started.scanId,
    });
    return started;
  });

const eventIsStaleSvc = (run: PullRequestRun, key: PullKey, currentSha: string): Effect.Effect<boolean, DbError> =>
  Effect.gen(function* () {
    const { tenant, event } = run;
    const head = event.pull_request.head_sha;
    const claimed = yield* tenant((db) => claimedHeadsEffect(db, key));
    if (claimed.length > 0 && claimed[0] !== head && claimed.includes(head)) return true;
    return currentSha.toLowerCase() !== head.toLowerCase();
  });

export const handlePullRequestSvc = (
  run: PullRequestRun,
): Effect.Effect<{ handled: boolean }, DbError | ExternalError> =>
  Effect.gen(function* () {
    const { tenant, gateway, accountId, event } = run;
    const pull = event.pull_request;
    const repo = event.repository.full_name.toLowerCase();
    const key: PullKey = { tenantId: accountId, installId: event.installation.id, repo, prNumber: pull.number };

    if (SOURCE_PULL_END_ACTIONS.includes(event.action)) {
      yield* tenant((db) => closeKnownPullEffect(db, key));
      yield* stopLiveScansSvc(run, key);
      yield* tenant((db) => dropPullEffect(db, key));
      return { handled: true };
    }
    if (!SOURCE_PULL_START_ACTIONS.includes(event.action)) return { handled: false };
    const check = yield* tenant((db) => findRepoCheckEffect(db, accountId, key.installId, repo));
    if (check === null || !check.enabled) return { handled: false };

    const known = yield* tenant((db) => findKnownPullEffect(db, key));
    if (known?.closed && event.action !== "reopened") return { handled: false };
    if (event.action === "edited" && (known === null || known.baseRef === pull.base_ref)) return { handled: false };
    const current = yield* gateway.pullHead({ installId: key.installId, repo, prNumber: pull.number });
    if (yield* eventIsStaleSvc(run, key, current.headSha)) return { handled: false };

    const headRepo = current.headRepo?.toLowerCase() ?? null;
    const sameRepo = headRepo === repo;
    yield* tenant((db) =>
      upsertKnownPullEffect(db, {
        ...key,
        headSha: pull.head_sha,
        headRef: pull.head_ref,
        baseRef: pull.base_ref,
        headRepo,
        sameRepo,
        draft: pull.draft === true,
        closed: false,
      }),
    );
    if (pull.draft === true) {
      yield* stopLiveScansSvc(run, key);
      return { handled: false };
    }
    if (!sameRepo) {
      yield* gateway.setPullStatus({
        installId: key.installId,
        repo,
        prNumber: pull.number,
        sha: pull.head_sha,
        state: "failure",
        text: SOURCE_PULL_FORK_STATUS_TEXT.slice(0, SOURCE_STATUS_TEXT_MAX),
      });
      yield* writePullCardSvc(
        gateway,
        { installId: key.installId, repo, prNumber: pull.number },
        { state: "failure", text: SOURCE_PULL_FORK_STATUS_TEXT, introduced: null, scanId: null, offerScan: false },
      );
      return { handled: false };
    }
    if (known !== null && known.baseRef !== pull.base_ref) {
      yield* stopLiveScansSvc(run, key);
      yield* tenant((db) => dropHeadClaimsEffect(db, key, { headSha: pull.head_sha, baseRef: pull.base_ref }));
    }
    const started = yield* beginPullScanSvc(run, key, check, {
      scanRepo: event.repository.full_name,
      headSha: pull.head_sha,
      headRef: pull.head_ref,
      baseRef: pull.base_ref,
    });
    return { handled: started !== null };
  });
