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
  finishCrossCheckJobsEffect,
  findingKey,
  hasClaimedCrossCheckJobEffect,
  heldFindingKeysEffect,
  projectRepoIdsEffect,
  upsertVerdictsEffect,
} from "#/modules/cross-check/queries";
import type { SealedVerdictRow } from "#/modules/cross-check/types";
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
    const claimed = yield* hasClaimedCrossCheckJobEffect(db, accountId, runner.runnerId, projectId);
    if (!claimed) return yield* new Conflict({ message: CROSS_CHECK_NO_CLAIMED_JOB });
    if (body.outcome !== "succeeded") {
      yield* finishCrossCheckJobsEffect(db, accountId, runner.runnerId, projectId, "failed", now);
      return CROSS_CHECK_NOTHING_RECORDED;
    }

    const named = [
      ...body.repos.map((commit) => commit.repoId),
      ...body.verdicts.flatMap((judged) => [judged.repoId, ...judged.citations.map((citation) => citation.repoId)]),
    ];
    if (named.some((repoId) => !members.has(repoId)))
      return yield* new Invalid({ message: CROSS_CHECK_REPO_NOT_IN_PROJECT });

    const verdicts = lastPerFinding(body.verdicts);
    const held = yield* heldFindingKeysEffect(db, accountId, verdicts);
    if (verdicts.some((judged) => !held.has(findingKey(judged.repoId, judged.fingerprint))))
      return yield* new Invalid({ message: CROSS_CHECK_FINDING_NOT_FOUND });

    const sealer = yield* sealerEffect(db, masterKey, accountId);
    const rows: SealedVerdictRow[] = yield* Effect.tryPromise({
      try: () =>
        Promise.all(
          verdicts.map(async (judged) => ({
            repoId: judged.repoId,
            fingerprint: judged.fingerprint,
            verdict: citedOrUnverified(judged),
            citationsJson: await sealer.text(JSON.stringify(judged.citations)),
            note: await sealer.textOrNull(judged.note ?? null),
            commits: body.repos,
          })),
        ),
      catch: toExternalError,
    });
    yield* upsertVerdictsEffect(db, accountId, rows, now);
    yield* finishCrossCheckJobsEffect(db, accountId, runner.runnerId, projectId, "succeeded", now);
    return {
      recorded: true,
      stored: rows.length,
      downgraded: verdicts.filter((judged) => citedOrUnverified(judged) !== judged.verdict).length,
    };
  });
