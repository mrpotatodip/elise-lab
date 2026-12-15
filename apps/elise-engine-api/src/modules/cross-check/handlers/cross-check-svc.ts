import { Effect } from "effect";
import type {
  CrossCheckResult,
  CrossCheckResultSaved,
  CrossCheckResultVerdict,
  RunnerIdentity,
} from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import { Conflict, Invalid, NotFound, toExternalError, type DbError, type ExternalError } from "#/lib/effect-query";
import {
  CROSS_CHECK_FINDING_NOT_FOUND,
  CROSS_CHECK_NO_CLAIMED_JOB,
  CROSS_CHECK_NOTHING_RECORDED,
  CROSS_CHECK_PROJECT_NOT_FOUND,
  CROSS_CHECK_REPO_NOT_IN_PROJECT,
} from "#/modules/cross-check/constants";
import {
  finishClaimedCrossCheckJobEffect,
  heldFindingStatesEffect,
  projectRepoIdsEffect,
  upsertVerdictsEffect,
} from "#/modules/cross-check/queries";
import { JobRepoIdsSchema } from "#/modules/cross-check/schemas";
import type { SealedVerdictRow } from "#/modules/cross-check/types";
import { findingKey } from "#/modules/cross-check/utils";
import { sealerEffect } from "#/modules/sealed-data";

const lastPerFinding = (verdicts: readonly CrossCheckResultVerdict[]) => [
  ...new Map(verdicts.map((judged) => [findingKey(judged.repoId, judged.fingerprint), judged])).values(),
];

const citedOrUnverified = (judged: CrossCheckResultVerdict) =>
  judged.verdict !== "unverified" && judged.citations.length === 0 ? "unverified" : judged.verdict;

export const saveCrossCheckResultSvc = (
  db: AppDbType,
  runner: RunnerIdentity,
  projectId: string,
  body: CrossCheckResult,
  masterKey: string | undefined,
  now: Date,
): Effect.Effect<CrossCheckResultSaved, NotFound | Invalid | Conflict | DbError | ExternalError> =>
  Effect.gen(function* () {
    const accountId = runner.accountId;
    const members = yield* projectRepoIdsEffect(db, accountId, projectId);
    if (members === null) return yield* new NotFound({ message: CROSS_CHECK_PROJECT_NOT_FOUND });
    const sealer = yield* sealerEffect(db, masterKey, accountId);
    const succeeded = body.outcome === "succeeded";
    const reason = succeeded
      ? null
      : yield* Effect.tryPromise({ try: () => sealer.textOrNull(body.reason ?? null), catch: toExternalError });
    const state = succeeded ? "succeeded" : body.outcome === "stopped" ? "cancelled" : "failed";
    const finished = yield* finishClaimedCrossCheckJobEffect(
      db,
      accountId,
      runner.runnerId,
      projectId,
      body.jobId,
      { state, reason },
      now,
    );
    if (finished === null) return yield* new Conflict({ message: CROSS_CHECK_NO_CLAIMED_JOB });
    if (!succeeded) return CROSS_CHECK_NOTHING_RECORDED;

    const started = yield* Effect.tryPromise({
      try: async () => JobRepoIdsSchema.parse(JSON.parse(await sealer.open.text(finished.payloadJson))),
      catch: toExternalError,
    }).pipe(
      Effect.map((job) => new Set(job.repos.map((repo) => repo.repoId))),
      Effect.orElseSucceed(() => new Set<string>()),
    );
    const named = [
      ...body.repos.map((commit) => commit.repoId),
      ...body.verdicts.flatMap((judged) => [judged.repoId, ...judged.citations.map((citation) => citation.repoId)]),
    ];
    if (named.some((repoId) => !members.has(repoId) && !started.has(repoId)))
      return yield* new Invalid({ message: CROSS_CHECK_REPO_NOT_IN_PROJECT });

    const left = (repoId: string) => !members.has(repoId);
    const kept = lastPerFinding(body.verdicts).filter(
      (judged) => ![judged.repoId, ...judged.citations.map((citation) => citation.repoId)].some(left),
    );
    const commits = body.repos.filter((commit) => !left(commit.repoId));
    const states = yield* heldFindingStatesEffect(db, accountId, kept);
    if (kept.some((judged) => !states.has(findingKey(judged.repoId, judged.fingerprint))))
      return yield* new Invalid({ message: CROSS_CHECK_FINDING_NOT_FOUND });
    const verdicts = kept.filter((judged) => states.get(findingKey(judged.repoId, judged.fingerprint)) === true);

    const rows: SealedVerdictRow[] = yield* Effect.tryPromise({
      try: () =>
        Promise.all(
          verdicts.map(async (judged) => ({
            repoId: judged.repoId,
            fingerprint: judged.fingerprint,
            verdict: citedOrUnverified(judged),
            citationsJson: await sealer.text(JSON.stringify(judged.citations)),
            note: await sealer.textOrNull(judged.note ?? null),
            commits,
          })),
        ),
      catch: toExternalError,
    });
    yield* upsertVerdictsEffect(db, accountId, rows, now);
    return {
      recorded: true,
      stored: rows.length,
      downgraded: verdicts.filter((judged) => citedOrUnverified(judged) !== judged.verdict).length,
      dropped: body.verdicts.length - rows.length,
    };
  });
