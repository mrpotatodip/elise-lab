import { Effect } from "effect";
import { FREE_START_CODES, type FreeKeep } from "@repo/contracts/elise";
import {
  Conflict,
  Forbidden,
  Invalid,
  RateLimited,
  toExternalError,
  type DbError,
  type ExternalError,
} from "#/lib/effect-query";
import { ScanOptionsSchema, type ScanParams } from "#/schemas";
import { normalizeBranchName } from "#/modules/branches";
import {
  RUNNER_ARCHIVE_UNSUPPORTED,
  RUNNER_JOB_NOT_CONNECTED,
  RUNNER_PLAN_HOSTED_MESSAGE,
} from "#/modules/runners/constants";
import { newScanId } from "#/modules/scan-store";
import { repoPlacesOf, type ScanRepo } from "#/modules/scan-ledger";
import type { CreateScanBody, ScanQueued } from "#/modules/scans/schemas";
import type {
  CreateScanEnv,
  LinkArchive,
  QueuedScan,
  RunnerSources,
  StarterIsAdmin,
  SubmitScanDeps,
} from "#/modules/scans/types";
import { budgetCapOf, budgetRefusalHintOf, fixCheckRefusalOf, limitPathOf, scanRefusalOf } from "#/modules/scans/utils";
import {
  BILLING_FREE_ADMIN_ONLY_MESSAGE,
  effectivePlanOf,
  freeBlockOf,
  freePickRefusalOf,
  isOnFree,
  scanBlockOf,
} from "#/modules/billing";
import { holdOf, type HoldCredit, type ReleaseCredit } from "#/modules/credit";
import { budgetUsdOf, reservedUsdOf, type MonthSpend } from "#/modules/usage";
import type { TenantEffect } from "#/lib/tenant-effect";
import { DEFAULT_SOURCE_PROVIDER_ID, sourceProviderOf } from "#/providers/registry";
import {
  SCANS_FIX_CHECK_RUNNER_ONLY_MESSAGE,
  SCANS_NO_CLOUD_MESSAGE,
  SCANS_RUNNER_ONLY_MESSAGE,
  SCANS_SCOPE_RUNNER_ONLY_MESSAGE,
} from "#/modules/scans/constants";
import type { Bindings } from "#/types/variables";

export const ARCHIVE_NOT_LINKED = "archive_id: this Scan cannot read a zip";

const refusePickEffect = (keptId: string | null | undefined, wantedId: string): Effect.Effect<void, Conflict> => {
  const refusal = freePickRefusalOf(keptId, wantedId);
  return refusal ? Effect.fail(new Conflict(refusal)) : Effect.void;
};

export const requireFreeStarterEffect = (
  env: Pick<Bindings, "FREE_PLAN">,
  spend: MonthSpend,
  isAdmin: StarterIsAdmin | undefined,
): Effect.Effect<void, Forbidden | ExternalError> => {
  if (isAdmin === undefined || !isOnFree(env, spend.plan)) return Effect.void;
  const refusal = new Forbidden({ message: BILLING_FREE_ADMIN_ONLY_MESSAGE, code: FREE_START_CODES.adminOnly });
  return Effect.filterOrFail(
    isAdmin,
    (admin) => admin,
    () => refusal,
  ).pipe(Effect.asVoid);
};

export const queueScanSvc = (
  env: CreateScanEnv,
  repo: Pick<
    ScanRepo,
    | "ensureRepo"
    | "restoreRepo"
    | "create"
    | "mark"
    | "lockActiveScans"
    | "lockFreePlaces"
    | "activeSince"
    | "freeUse"
    | "freeKeep"
    | "fixCheckSource"
  >,
  accountId: string,
  input: CreateScanBody,
  spend: MonthSpend,
  hold?: HoldCredit,
  runnerSources?: RunnerSources,
  linkArchive?: LinkArchive,
  actorUserId?: string,
  resumesScanId?: string,
): Effect.Effect<QueuedScan, Invalid | RateLimited | Conflict | DbError | ExternalError> =>
  Effect.gen(function* () {
    const provider = sourceProviderOf(input.provider ?? DEFAULT_SOURCE_PROVIDER_ID);
    if (!provider.capabilities.cloudScans && input.runner_id === undefined)
      return yield* new Invalid({ message: SCANS_RUNNER_ONLY_MESSAGE });

    const { onFree, plan } = effectivePlanOf(env, spend.plan);
    const ownKeyScan = input.runner_id !== undefined || (plan ? plan.keySource === "account" : spend.ownKey);
    const profile = input.profile ?? "quick";
    const cap = budgetCapOf(env, { profile, onRunner: input.runner_id !== undefined });
    if (!cap.ok) return yield* new Invalid({ message: cap.message });
    const maxBudgetUsd = input.max_budget_usd ?? cap.defaultUsd;
    if (maxBudgetUsd > cap.ceilingUsd)
      return yield* new Invalid({ message: `max_budget_usd: must be at most ${cap.ceilingUsd}` });

    const scopePaths = input.scope_paths?.length ? input.scope_paths : undefined;
    if (scopePaths !== undefined && input.runner_id === undefined)
      return yield* new Invalid({ message: SCANS_SCOPE_RUNNER_ONLY_MESSAGE });

    const fixCheckOf = input.fix_check_of;
    if (fixCheckOf !== undefined && input.runner_id === undefined)
      return yield* new Invalid({ message: SCANS_FIX_CHECK_RUNNER_ONLY_MESSAGE });

    const options = yield* Effect.try(() =>
      ScanOptionsSchema.parse({
        skill: "full",
        model: input.model ?? env.MODEL,
        effort: input.effort ?? env.EFFORT,
        profile,
        maxBudgetUsd,
        scopePaths,
      }),
    ).pipe(Effect.orDie);

    const block = onFree
      ? null
      : scanBlockOf(plan, env.BILLING_ENFORCED === "true" || !ownKeyScan || input.runner_id !== undefined, new Date());
    if (block) return yield* new RateLimited(block);
    if ((onFree || plan?.hostedScansAllowed === false) && input.runner_id === undefined) {
      return yield* new RateLimited({ code: "RUNNER_PLAN_HOSTED", message: RUNNER_PLAN_HOSTED_MESSAGE });
    }

    const limitPath = limitPathOf({
      skill: options.skill,
      runner: input.runner_id === undefined ? null : { id: input.runner_id },
    });
    yield* repo.lockActiveScans(accountId);
    const nowMs = Date.now();
    const activeScans = yield* repo.activeSince(accountId, nowMs);
    const refusal = scanRefusalOf(env, limitPath, activeScans.filter((scan) => limitPathOf(scan) === limitPath).length);
    if (refusal) return yield* new RateLimited(refusal);
    const freeBlock = onFree ? freeBlockOf(yield* repo.freeUse(accountId, nowMs)) : null;
    if (freeBlock) return yield* new RateLimited(freeBlock);

    const keep: FreeKeep = onFree ? yield* repo.freeKeep(accountId) : {};
    const runnerId = input.runner_id;
    if (runnerId !== undefined) {
      yield* refusePickEffect(keep.runnerId, runnerId);
      const sources = runnerSources ? yield* runnerSources(runnerId) : null;
      if (sources === null) return yield* new Invalid({ message: RUNNER_JOB_NOT_CONNECTED });
      if (provider.capabilities.isArchive && !sources.includes("archive"))
        return yield* new Invalid({ message: RUNNER_ARCHIVE_UNSUPPORTED });
    }
    const onRunner = runnerId !== undefined;

    const usesOwnKey = onRunner || (plan ? plan.keySource === "account" : spend.ownKey);
    if (!onRunner && plan?.keySource === "account" && !spend.ownKey) {
      return yield* new RateLimited({
        code: "OWN_KEY_REQUIRED",
        message: "This plan runs scans on your own Anthropic key. Add it in Settings to run scans.",
      });
    }
    if (!onRunner && plan && plan.monthlyScanAllowance !== null && spend.scans >= plan.monthlyScanAllowance) {
      return yield* new RateLimited({
        code: "SCAN_ALLOWANCE_EXCEEDED",
        message: `This plan allows ${plan.monthlyScanAllowance} scans a month and this account has used them. The allowance starts again on the 1st`,
      });
    }
    const holdUsd = !onRunner && plan && plan.keySource === "platform" ? holdOf(maxBudgetUsd, plan.creditMarkup) : 0;
    if (plan && holdUsd > plan.creditBalanceUsd) {
      return yield* new RateLimited({
        code: "INSUFFICIENT_CREDIT",
        message: `This scan could take up to $${holdUsd.toFixed(2)} of credit, but the balance is $${Math.max(0, plan.creditBalanceUsd).toFixed(2)}. Top up in Settings`,
      });
    }

    if (!onRunner && (spend.budgetOverrideUsd !== null || (plan === null && !usesOwnKey))) {
      const markup = plan && plan.keySource === "platform" ? plan.creditMarkup : 1;
      const budgetUsd = budgetUsdOf(spend, env);
      const reservedUsd = reservedUsdOf(activeScans);
      const usedUsd = (spend.spentUsd + reservedUsd + maxBudgetUsd) * markup;
      if (usedUsd > budgetUsd) {
        const leftUsd = budgetUsd - (spend.spentUsd + reservedUsd) * markup;
        const hint = `. ${budgetRefusalHintOf(profile, leftUsd, markup)}`;
        return yield* new RateLimited({
          code: "MONTHLY_BUDGET_EXCEEDED",
          message: `This scan could cost up to $${(maxBudgetUsd * markup).toFixed(2)}, but only $${Math.max(0, leftUsd).toFixed(2)} of the $${budgetUsd} monthly budget is left${hint}`,
        });
      }
    }

    const places = repoPlacesOf(onFree);
    if (onFree) yield* repo.lockFreePlaces(accountId);
    const record = yield* repo.ensureRepo(accountId, input.repo, input.provider, onFree ? places : undefined);
    yield* refusePickEffect(keep.repoId, record.id);
    if (fixCheckOf !== undefined) {
      const first = yield* repo.fixCheckSource(accountId, fixCheckOf);
      const refused = fixCheckRefusalOf(fixCheckOf, first, record.id);
      if (refused) return yield* new Invalid({ message: refused });
    }
    const ref = input.ref === undefined ? undefined : (normalizeBranchName(input.ref) ?? undefined);
    const params: ScanParams = {
      scanId: newScanId(),
      accountId,
      repo: record.url,
      ref,
      options,
      keySource: usesOwnKey ? "account" : "platform",
      runnerId,
      resumesScanId,
      fixCheckOf,
      createdAt: new Date().toISOString(),
    };
    yield* repo.create(params, record.id, Date.now());
    const { fixedBranch } = provider;
    if (fixedBranch !== null || input.archive_id !== undefined) {
      if (!linkArchive || fixedBranch === null || input.archive_id === undefined)
        return yield* new Invalid({ message: ARCHIVE_NOT_LINKED });
      yield* linkArchive({
        scanId: params.scanId,
        repoId: record.id,
        archiveId: input.archive_id,
        branch: fixedBranch,
      });
    }
    yield* repo.restoreRepo(accountId, record.id, actorUserId, places);
    if (holdUsd > 0) {
      if (!hold) return yield* Effect.die(new Error("a platform plan needs a credit hold"));
      const held = yield* hold(params.scanId, holdUsd);
      if (!held.held) {
        yield* repo
          .mark(accountId, params.scanId, { status: "failed", error: "not enough credit for this scan" })
          .pipe(Effect.ignore);
        return yield* new RateLimited({
          code: "INSUFFICIENT_CREDIT",
          message: `This scan could take up to $${holdUsd.toFixed(2)} of credit, but the balance is $${Math.max(0, held.balanceUsd).toFixed(2)}. Top up in Settings`,
        });
      }
    }
    return { params, holdUsd };
  });

export const abandonScanSvc = (
  repo: Pick<ScanRepo, "mark">,
  queued: QueuedScan,
  error: string,
  release?: ReleaseCredit,
): Effect.Effect<void> =>
  Effect.all(
    [
      repo
        .mark(queued.params.accountId, queued.params.scanId, {
          status: "failed",
          error,
          ...(queued.params.resumesScanId !== undefined && { resumesScanId: null }),
        })
        .pipe(Effect.ignore),
      queued.holdUsd > 0 && release ? release(queued.params.scanId).pipe(Effect.ignore) : Effect.void,
    ],
    { discard: true },
  );

export const startScanSvc = (
  env: CreateScanEnv,
  queued: QueuedScan,
  abandon: (error: string) => Effect.Effect<void>,
): Effect.Effect<ScanQueued, ExternalError> =>
  Effect.tryPromise({
    try: () => env.SCAN_WORKFLOW_FULL.create({ id: queued.params.scanId, params: queued.params }),
    catch: toExternalError,
  }).pipe(
    Effect.tapError((error) => abandon(`could not start the workflow: ${String(error.cause)}`)),
    Effect.as({ scanId: queued.params.scanId, status: "queued" as const, ...queued.params.options }),
  );

export const createScanSvc = (
  env: CreateScanEnv,
  repo: ScanRepo,
  accountId: string,
  input: CreateScanBody,
  spend: MonthSpend,
  hold?: HoldCredit,
  runnerSources?: RunnerSources,
  release?: ReleaseCredit,
): Effect.Effect<ScanQueued, Invalid | RateLimited | Conflict | DbError | ExternalError> =>
  queueScanSvc(env, repo, accountId, input, spend, hold, runnerSources).pipe(
    Effect.flatMap((queued) => startScanSvc(env, queued, (error) => abandonScanSvc(repo, queued, error, release))),
  );

export const spendStartingTrialEffect = (
  env: Pick<Bindings, "FREE_PLAN">,
  db: Parameters<SubmitScanDeps["monthSpend"]>[0],
  deps: Pick<SubmitScanDeps, "monthSpend" | "startTrial">,
  accountId: string,
  runnerId: string | undefined,
): Effect.Effect<MonthSpend, DbError> =>
  deps
    .monthSpend(db, accountId)
    .pipe(
      Effect.flatMap((spend) =>
        spend.plan !== null || runnerId === undefined || isOnFree(env, spend.plan)
          ? Effect.succeed(spend)
          : deps.startTrial(db, accountId).pipe(Effect.map((plan) => ({ ...spend, plan }))),
      ),
    );

export const submitScanSvc = (
  env: Bindings,
  tenant: TenantEffect,
  deps: SubmitScanDeps,
  accountId: string,
  input: CreateScanBody,
  actorUserId?: string,
  isAdmin?: StarterIsAdmin,
): Effect.Effect<ScanQueued, Invalid | RateLimited | Conflict | Forbidden | DbError | ExternalError> =>
  (input.runner_id === undefined && !deps.cloudScansOffered
    ? Effect.fail(new Invalid({ message: SCANS_NO_CLOUD_MESSAGE }))
    : tenant((db) =>
        spendStartingTrialEffect(env, db, deps, accountId, input.runner_id).pipe(
          Effect.tap((spend) => requireFreeStarterEffect(env, spend, isAdmin)),
          Effect.flatMap((spend) =>
            queueScanSvc(
              env,
              deps.scanRepo(env, db),
              accountId,
              input,
              spend,
              (scanId, holdUsd) => deps.holdCredit(db, accountId, scanId, holdUsd),
              (runnerId) => deps.connectedRunnerSources(db, accountId, runnerId, actorUserId),
              (link) => deps.linkArchive(db, accountId, link),
              actorUserId,
            ),
          ),
        ),
      )
  ).pipe(
    Effect.flatMap((queued) =>
      startScanSvc(env, queued, (error) =>
        tenant((db) =>
          abandonScanSvc(deps.scanRepo(env, db), queued, error, (scanId) => deps.releaseCredit(db, accountId, scanId)),
        ).pipe(Effect.ignore),
      ),
    ),
  );
