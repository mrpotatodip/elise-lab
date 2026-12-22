import { Effect } from "effect";
import {
  SOURCE_REPO_CHECK_MAX_CAP_USD,
  SourcePullRequestEventSchema,
  TANSTACK_HOST,
  type SourcePullRequestEvent,
} from "@repo/contracts/elise";
import type { TenantDbType } from "#/lib/db-connection";
import { Conflict, Forbidden, Invalid, RateLimited, type DbError, type ExternalError } from "#/lib/effect-query";
import { log } from "#/lib/log";
import { jobTakenSvc } from "#/modules/runners/handlers";
import type { RunnerMailboxOf } from "#/modules/runners/types";
import { settleScanSvc } from "#/modules/scan-settlement";
import {
  abandonScanSvc,
  queueScanSvc,
  requireFreeStarterEffect,
  spendStartingTrialEffect,
  startScanSvc,
  stopScanSvc,
} from "#/modules/scans/handlers";
import type { SubmitScanDeps } from "#/modules/scans/types";
import {
  SOURCE_PULL_END_ACTIONS,
  SOURCE_PULL_START_ACTIONS,
  SOURCE_STATUS_TEXT_MAX,
} from "#/modules/source-app/constants";
import {
  attachPullScanEffect,
  claimPullScanEffect,
  dropKnownPullEffect,
  dropPullEffect,
  findRepoCheckEffect,
  upsertKnownPullEffect,
  livePullScanIdsEffect,
  releasePullClaimEffect,
  type PullKey,
  type RepoCheckRow,
} from "#/modules/source-app/queries";
import type { SourceAppGateway } from "#/modules/source-app/types";
import { writePullCardSvc } from "./pull-card-svc";
import type { AppDeps, Bindings } from "#/types/variables";

export type PullScanRun = {
  env: Bindings;
  db: TenantDbType;
  deps: SubmitScanDeps & Pick<AppDeps, "teardownScan">;
  gateway: SourceAppGateway;
  mailboxOf: RunnerMailboxOf;
  accountId: string;
  now: Date;
};

export type PullRequestRun = PullScanRun & { event: SourcePullRequestEvent };

export type DiffTarget = { scanRepo: string; headSha: string; headRef: string; baseRef: string };

export const parsePullRequestEventSvc = (rawBody: string): Effect.Effect<SourcePullRequestEvent | null> =>
  Effect.try({
    try: () => SourcePullRequestEventSchema.parse(JSON.parse(rawBody)),
    catch: () => new Invalid({ message: "The event is not a pull request event" }),
  }).pipe(Effect.catchTag("Invalid", () => Effect.succeed(null)));

const headIsInSameRepo = ({ repository, pull_request: pull }: SourcePullRequestEvent): boolean =>
  pull.fork !== true &&
  pull.head_repo_full_name !== undefined &&
  pull.head_repo_full_name.toLowerCase() === repository.full_name.toLowerCase();

export const stopLiveScansSvc = (
  run: PullScanRun,
  key: PullKey,
  exceptClaimId?: string,
): Effect.Effect<void, DbError> =>
  Effect.gen(function* () {
    const { env, db, deps, mailboxOf, accountId, now } = run;
    const repo = deps.scanRepo(env, db);
    for (const scanId of yield* livePullScanIdsEffect(db, key, exceptClaimId)) {
      yield* stopScanSvc(
        repo,
        accountId,
        scanId,
        now,
        (id) => deps.teardownScan(env, id),
        (input) => settleScanSvc(db, { ...input, source: { by: "stop" } }),
        (tokenHash) => jobTakenSvc(mailboxOf(tokenHash), scanId),
      ).pipe(Effect.catchTags({ Conflict: () => Effect.void, NotFound: () => Effect.void }));
    }
  });

export type Started = { scanId: string } | { refused: string };

const startDiffScanSvc = (
  run: PullScanRun,
  check: RepoCheckRow,
  target: DiffTarget,
): Effect.Effect<Started, DbError | ExternalError> =>
  Effect.gen(function* () {
    const { env, db, deps, accountId } = run;
    const spend = yield* spendStartingTrialEffect(env, db, deps, accountId, check.runnerId);
    yield* requireFreeStarterEffect(env, db, spend, accountId, check.ownerUserId);
    const queued = yield* queueScanSvc(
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
    );
    const answer = yield* startScanSvc(env, queued, (error) =>
      abandonScanSvc(deps.scanRepo(env, db), queued, error, (scanId) => deps.releaseCredit(db, accountId, scanId)),
    );
    return { scanId: answer.scanId };
  }).pipe(
    Effect.catchTags({
      Invalid: (error: Invalid) => Effect.succeed({ refused: error.message }),
      RateLimited: (error: RateLimited) => Effect.succeed({ refused: error.message }),
      Conflict: (error: Conflict) => Effect.succeed({ refused: error.message }),
      Forbidden: (error: Forbidden) => Effect.succeed({ refused: error.message }),
    }),
  );

export const beginPullScanSvc = (
  run: PullScanRun,
  key: PullKey,
  check: RepoCheckRow,
  target: DiffTarget,
): Effect.Effect<Started | null, DbError | ExternalError> =>
  Effect.gen(function* () {
    const { db, gateway } = run;
    const claimId = yield* claimPullScanEffect(db, { ...key, headSha: target.headSha, baseRef: target.baseRef });
    if (claimId === null) return null;
    yield* stopLiveScansSvc(run, key, claimId);

    const started = yield* startDiffScanSvc(run, check, target).pipe(
      Effect.tapError(() => releasePullClaimEffect(db, claimId).pipe(Effect.ignore)),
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
      const text = `Elise could not start the Scan: ${started.refused}`;
      yield* status("failure", text).pipe(
        Effect.tapError(() => releasePullClaimEffect(db, claimId).pipe(Effect.ignore)),
      );
      yield* writePullCardSvc(gateway, card, { state: "failure", text, introduced: null, scanId: null });
      return started;
    }
    yield* attachPullScanEffect(db, claimId, started.scanId);
    const pending = "Elise is scanning this pull request";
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

export const FORK_NOT_SCANNED =
  "Elise does not scan pull requests from forks, so this one was not read. A fork controls its own branches, so a diff against its base cannot be trusted";

export const handlePullRequestSvc = (
  run: PullRequestRun,
): Effect.Effect<{ handled: boolean }, DbError | ExternalError> =>
  Effect.gen(function* () {
    const { db, gateway, accountId, event } = run;
    const pull = event.pull_request;
    const repo = event.repository.full_name.toLowerCase();
    const key: PullKey = { tenantId: accountId, installId: event.installation.id, repo, prNumber: pull.number };

    if (SOURCE_PULL_END_ACTIONS.includes(event.action)) {
      yield* stopLiveScansSvc(run, key);
      yield* dropPullEffect(db, key);
      yield* dropKnownPullEffect(db, key);
      return { handled: true };
    }
    if (!SOURCE_PULL_START_ACTIONS.includes(event.action)) return { handled: false };
    const check = yield* findRepoCheckEffect(db, accountId, key.installId, repo);
    if (check === null || !check.enabled) return { handled: false };

    const sameRepo = headIsInSameRepo(event);
    yield* upsertKnownPullEffect(db, {
      ...key,
      headSha: pull.head_sha,
      headRef: pull.head_ref,
      baseRef: pull.base_ref,
      headRepo: pull.head_repo_full_name?.toLowerCase() ?? null,
      sameRepo,
      draft: pull.draft === true,
    });
    if (pull.draft === true) return { handled: false };
    if (!sameRepo) {
      yield* gateway.setPullStatus({
        installId: key.installId,
        repo,
        prNumber: pull.number,
        sha: pull.head_sha,
        state: "failure",
        text: FORK_NOT_SCANNED.slice(0, SOURCE_STATUS_TEXT_MAX),
      });
      yield* writePullCardSvc(
        gateway,
        { installId: key.installId, repo, prNumber: pull.number },
        { state: "failure", text: FORK_NOT_SCANNED, introduced: null, scanId: null, offerScan: false },
      );
      return { handled: false };
    }
    const started = yield* beginPullScanSvc(run, key, check, {
      scanRepo: event.repository.full_name,
      headSha: pull.head_sha,
      headRef: pull.head_ref,
      baseRef: pull.base_ref,
    });
    return { handled: started !== null };
  });
