import { Effect } from "effect";
import type { AppDbType } from "#/lib/db-connection";
import {
  type Conflict,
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
  RUNNER_PROVIDER_UNSUPPORTED,
  RUNNER_FIX_CHECK_UNSUPPORTED,
  RUNNER_DIFF_SCAN_UNSUPPORTED,
  RUNNER_JOB_NOT_CONNECTED,
  RUNNER_PLAN_HOSTED_MESSAGE,
} from "#/modules/runners/constants";
import { SCAN_EFFORT, SCAN_PROFILE } from "#/constants";
import { newScanId } from "#/modules/scan-store";
import { repoPlacesOf, type ScanRepo, type ScanStart } from "#/modules/scan-ledger";
import { recordedModelOf } from "#/modules/scan-ledger/utils";
import type { CreateScanBody, ScanQueued } from "#/modules/scans/schemas";
import type {
  CreateScanEnv,
  DiffScanInput,
  LinkArchive,
  QueuedScan,
  RunnerSources,
  SubmitScanDeps,
} from "#/modules/scans/types";
import {
  budgetCapOf,
  budgetRefusalHintOf,
  fixCheckRefusalOf,
  limitPathOf,
  namedProblemsOf,
  scanRefusalOf,
} from "#/modules/scans/utils";
import { accountOwnerEffect } from "#/modules/account-owner";
import { effectivePlanOf, freeBlockOf, freeOwnerRefusalOf, isOnFree, scanBlockOf } from "#/modules/billing";
import { holdOf, type HoldCredit, type ReleaseCredit } from "#/modules/credit";
import { budgetUsdOf, reservedUsdOf, type MonthSpend } from "#/modules/usage";
import type { TenantEffect } from "#/lib/tenant-effect";
import { DEFAULT_SOURCE_PROVIDER_ID, sourceProviderOf } from "#/providers/registry";
import {
  SCANS_DIFF_NEEDS_RUNNER_AND_REF_MESSAGE,
  SCANS_FINDINGS_NEED_FIX_CHECK_MESSAGE,
  SCANS_FIX_CHECK_NO_FOLDERS_MESSAGE,
  SCANS_FIX_CHECK_RUNNER_ONLY_MESSAGE,
  SCANS_NO_CLOUD_MESSAGE,
  SCANS_RUNNER_ONLY_MESSAGE,
  SCANS_SCOPE_RUNNER_ONLY_MESSAGE,
} from "#/modules/scans/constants";
import type { Bindings } from "#/types/variables";

export const ARCHIVE_NOT_LINKED = "archive_id: this Scan cannot read a zip";

export const requireFreeStarterEffect = (
  env: Pick<Bindings, "FREE_PLAN">,
  db: AppDbType,
  spend: MonthSpend,
  accountId: string,
  userId: string | undefined,
): Effect.Effect<void, Forbidden | DbError> => {
  if (userId === undefined || !isOnFree(env, spend.plan)) return Effect.void;
  return accountOwnerEffect(db, accountId, userId).pipe(
    Effect.flatMap((owner) => {
      const refusal = freeOwnerRefusalOf(owner?.isCaller === true);
      return refusal ? Effect.fail(new Forbidden(refusal)) : Effect.void;
    }),
  );
};

type QueueScanOptions = {
  actorUserId?: string;
  resumesScanId?: string;
  diff?: DiffScanInput;
  start?: ScanStart;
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
    | "fixCheckSource"
    | "openProblemFingerprints"
  >,
  accountId: string,
  input: CreateScanBody,
  spend: MonthSpend,
  hold?: HoldCredit,
  runnerSources?: RunnerSources,
  linkArchive?: LinkArchive,
  { actorUserId, resumesScanId, diff, start }: QueueScanOptions = {},
): Effect.Effect<QueuedScan, Invalid | RateLimited | Conflict | DbError | ExternalError> =>
  Effect.gen(function* () {
    const diffBase = diff === undefined ? undefined : (normalizeBranchName(diff.base) ?? undefined);
    if (diff !== undefined && (diffBase === undefined || input.runner_id === undefined || !input.ref))
      return yield* new Invalid({ message: SCANS_DIFF_NEEDS_RUNNER_AND_REF_MESSAGE });
    const provider = sourceProviderOf(input.provider ?? DEFAULT_SOURCE_PROVIDER_ID);
    if (!provider.capabilities.cloudScans && input.runner_id === undefined)
      return yield* new Invalid({ message: SCANS_RUNNER_ONLY_MESSAGE });

    const { onFree, plan } = effectivePlanOf(env, spend.plan);
    const ownKeyScan = input.runner_id !== undefined || (plan ? plan.keySource === "account" : spend.ownKey);
    const cap = budgetCapOf(env, { onRunner: input.runner_id !== undefined });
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
    const isResume = resumesScanId !== undefined;
    if (fixCheckOf !== undefined && scopePaths !== undefined && !isResume)
      return yield* new Invalid({ message: SCANS_FIX_CHECK_NO_FOLDERS_MESSAGE });
    const asked = input.fix_check_findings;
    if (asked !== undefined && fixCheckOf === undefined)
      return yield* new Invalid({ message: SCANS_FINDINGS_NEED_FIX_CHECK_MESSAGE });

    const options = yield* Effect.try(() =>
      ScanOptionsSchema.parse({
        skill: "full",
        model: input.model ?? env.MODEL,
        ownModel: input.model === undefined,
        effort: SCAN_EFFORT,
        profile: SCAN_PROFILE,
        maxBudgetUsd,
        scopePaths,
        checkAgain: input.check_again === true ? true : undefined,
        diffBase,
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
    const refusal = scanRefusalOf(
      env,
      limitPath,
      activeScans.filter((scan) => limitPathOf(scan) === limitPath).length,
      onFree,
    );
    if (refusal) return yield* new RateLimited(refusal);
    const freeBlock = onFree ? freeBlockOf(yield* repo.freeUse(accountId, nowMs)) : null;
    if (freeBlock) return yield* new RateLimited(freeBlock);

    const runnerId = input.runner_id;
    if (runnerId !== undefined) {
      const sources = runnerSources ? yield* runnerSources(runnerId) : null;
      if (sources === null) return yield* new Invalid({ message: RUNNER_JOB_NOT_CONNECTED });
      if (provider.capabilities.isArchive && !sources.includes("archive"))
        return yield* new Invalid({ message: RUNNER_ARCHIVE_UNSUPPORTED });
      if (provider.runnerSource !== undefined && !sources.includes(provider.runnerSource))
        return yield* new Invalid({ message: RUNNER_PROVIDER_UNSUPPORTED });
      if (fixCheckOf !== undefined && !sources.includes("verify_fix"))
        return yield* new Invalid({ message: RUNNER_FIX_CHECK_UNSUPPORTED });
      if (diff !== undefined && !sources.includes("diff_scan"))
        return yield* new Invalid({ message: RUNNER_DIFF_SCAN_UNSUPPORTED });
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
        const hint = `. ${budgetRefusalHintOf(leftUsd)}`;
        return yield* new RateLimited({
          code: "MONTHLY_BUDGET_EXCEEDED",
          message: `This scan could cost up to $${(maxBudgetUsd * markup).toFixed(2)}, but only $${Math.max(0, leftUsd).toFixed(2)} of the $${budgetUsd} monthly budget is left${hint}`,
        });
      }
    }

    const places = repoPlacesOf(onFree);
    if (onFree) yield* repo.lockFreePlaces(accountId);
    const record = yield* repo.ensureRepo(accountId, input.repo, input.provider, onFree ? places : undefined);
    let fixCheckFindings = asked;
    if (fixCheckOf !== undefined) {
      const first = yield* repo.fixCheckSource(accountId, fixCheckOf);
      const refused = fixCheckRefusalOf(fixCheckOf, first, record.id);
      if (refused) return yield* new Invalid({ message: refused });
      if (asked !== undefined && !isResume && first?.branchId) {
        const named = namedProblemsOf(asked, yield* repo.openProblemFingerprints(accountId, first.branchId));
        if (named.refused !== undefined) return yield* new Invalid({ message: named.refused });
        fixCheckFindings = named.fingerprints;
      }
    }
    const ref = input.ref === undefined ? undefined : (normalizeBranchName(input.ref) ?? undefined);
    const params: ScanParams = {
      scanId: newScanId(),
      accountId,
      repo: record.url,
      ref,
      options: { ...options, fixCheckFindings },
      keySource: usesOwnKey ? "account" : "platform",
      runnerId,
      resumesScanId,
      fixCheckOf,
      kind: diff === undefined ? undefined : "diff",
      createdAt: new Date().toISOString(),
    };
    yield* repo.create(params, record.id, Date.now(), start);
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

const queuedAnswerOf = (params: ScanParams): ScanQueued => {
  const {
    ownModel: _ownModel,
    fixCheckFindings: _named,
    checkAgain: _again,
    diffBase: _base,
    ...shown
  } = params.options;
  return { scanId: params.scanId, status: "queued", ...shown, model: recordedModelOf(params) };
};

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
    Effect.as(queuedAnswerOf(queued.params)),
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
  diff?: DiffScanInput,
): Effect.Effect<ScanQueued, Invalid | RateLimited | Conflict | DbError | ExternalError> =>
  queueScanSvc(env, repo, accountId, input, spend, hold, runnerSources, undefined, { diff }).pipe(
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
  start?: ScanStart,
): Effect.Effect<ScanQueued, Invalid | RateLimited | Conflict | Forbidden | DbError | ExternalError> =>
  (input.runner_id === undefined && !deps.cloudScansOffered
    ? Effect.fail(new Invalid({ message: SCANS_NO_CLOUD_MESSAGE }))
    : tenant((db) =>
        spendStartingTrialEffect(env, db, deps, accountId, input.runner_id).pipe(
          Effect.tap((spend) => requireFreeStarterEffect(env, db, spend, accountId, actorUserId)),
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
              { actorUserId, start },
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
