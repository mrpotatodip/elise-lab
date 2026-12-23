import { Effect } from "effect";
import {
  SOURCE_REPO_CHECK_MAX_CAP_USD,
  type SourceInstallRepos,
  type SourceRepoCheck,
  type SourceRepoCheckBody,
} from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import { Forbidden, Invalid, NotFound, type DbError, type ExternalError } from "#/lib/effect-query";
import {
  SOURCE_CHECK_NOT_FOUND,
  SOURCE_CHECK_RUNNER_NOT_YOURS,
  SOURCE_CHECK_TAKEN,
  SOURCE_CHECK_TURN_OFF_FORBIDDEN,
  SOURCE_INSTALL_NOT_FOUND,
  SOURCE_REPO_NOT_IN_INSTALL,
} from "#/modules/source-app/constants";
import {
  disableCheckEffect,
  findCheckEffect,
  findRepoCheckEffect,
  installOfAccountEffect,
  listChecksEffect,
  upsertCheckEffect,
} from "#/modules/source-app/queries";
import type { RepoCheckRow, SourceAppGateway } from "#/modules/source-app/types";

const shownOf = ({ ownerUserId: _owner, ...shown }: RepoCheckRow): SourceRepoCheck => shown;

const liveInstallEffect = (
  db: AppDbType,
  accountId: string,
  installId: string,
): Effect.Effect<void, NotFound | DbError> =>
  installOfAccountEffect(db, accountId, installId).pipe(
    Effect.flatMap((install) =>
      install === null || install.uninstalledAt !== null
        ? Effect.fail(new NotFound({ message: SOURCE_INSTALL_NOT_FOUND }))
        : Effect.void,
    ),
  );

export const listInstallReposSvc = (
  db: AppDbType,
  gateway: SourceAppGateway,
  accountId: string,
  installId: string,
): Effect.Effect<SourceInstallRepos, NotFound | ExternalError | DbError> =>
  Effect.gen(function* () {
    yield* liveInstallEffect(db, accountId, installId);
    const repos = yield* gateway.installRepos(installId);
    const checks = new Map((yield* listChecksEffect(db, accountId, installId)).map((check) => [check.repo, check]));
    return {
      repos: repos.map((repo) => {
        const check = checks.get(repo);
        return { repo, check: check ? shownOf(check) : null };
      }),
    };
  });

export const setRepoCheckSvc = (
  db: AppDbType,
  gateway: SourceAppGateway,
  runnerSources: (runnerId: string, ownerUserId: string) => Effect.Effect<string[] | null, DbError>,
  accountId: string,
  userId: string,
  body: SourceRepoCheckBody,
): Effect.Effect<SourceRepoCheck, NotFound | Forbidden | Invalid | ExternalError | DbError> =>
  Effect.gen(function* () {
    yield* liveInstallEffect(db, accountId, body.installId);
    if (!(yield* gateway.installRepos(body.installId)).includes(body.repo))
      return yield* new Invalid({ message: SOURCE_REPO_NOT_IN_INSTALL });
    if ((yield* runnerSources(body.runnerId, userId)) === null)
      return yield* new Forbidden({ message: SOURCE_CHECK_RUNNER_NOT_YOURS });
    const existing = yield* findRepoCheckEffect(db, accountId, body.installId, body.repo);
    if (existing !== null && existing.enabled && existing.ownerUserId !== userId)
      return yield* new Forbidden({ message: SOURCE_CHECK_TAKEN });
    const id = yield* upsertCheckEffect(db, {
      tenantId: accountId,
      installId: body.installId,
      repo: body.repo,
      runnerId: body.runnerId,
      ownerUserId: userId,
      budgetCapUsd: body.budgetCapUsd ?? SOURCE_REPO_CHECK_MAX_CAP_USD,
    });
    const saved = yield* findCheckEffect(db, accountId, id);
    if (saved === null) return yield* new NotFound({ message: SOURCE_CHECK_NOT_FOUND });
    return shownOf(saved);
  });

export const turnOffRepoCheckSvc = (
  db: AppDbType,
  accountId: string,
  userId: string,
  isAdmin: boolean,
  checkId: string,
): Effect.Effect<SourceRepoCheck, NotFound | Forbidden | DbError> =>
  Effect.gen(function* () {
    const check = yield* findCheckEffect(db, accountId, checkId);
    if (check === null) return yield* new NotFound({ message: SOURCE_CHECK_NOT_FOUND });
    if (check.ownerUserId !== userId && !isAdmin)
      return yield* new Forbidden({ message: SOURCE_CHECK_TURN_OFF_FORBIDDEN });
    yield* disableCheckEffect(db, accountId, checkId);
    return { ...shownOf(check), enabled: false };
  });
