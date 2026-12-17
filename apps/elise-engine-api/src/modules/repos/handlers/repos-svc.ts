import { Effect } from "effect";
import { Invalid, NotFound, type Conflict, type DbError, type ExternalError } from "#/lib/effect-query";
import type {
  RepoBranchList,
  RepoDetail,
  RepoFindingList,
  RepoFindingsQuery,
  RepoList,
  ScanDiff,
  ScanStatus,
} from "@repo/contracts/elise";
import type { AppDbType, AppTxDbType, TenantDbType } from "#/lib/db-connection";
import { holdFreePlacesEffect, type FreeSwitch } from "#/modules/billing";
import { repoPlacesOf, scanReads } from "#/modules/scan-ledger";
import { REPOS_HISTORY_LIMIT } from "#/modules/repos/constants";
import { addBranchesEffect, isCommitId, listBranchesEffect, normalizeBranchName } from "#/modules/branches";
import {
  addRepoEffect,
  commitTotalsEffect,
  getRepoEffect,
  listRepoBranchesEffect,
  listReposEffect,
  repoFindingsEffect,
  restoreRepoEffect,
  scanDiffEffect,
} from "#/modules/repos/queries";
import type { AddBranchBody, AddRepoBody } from "#/modules/repos/schemas";
import { severityRank } from "#/modules/repos/utils";
import { unsealerEffect, type Unsealer } from "#/modules/sealed-data";
import { DEFAULT_SOURCE_PROVIDER_ID, sourceProviderOf } from "#/providers/registry";

export const listReposSvc = (db: AppDbType, accountId: string, removedOnly = false): Effect.Effect<RepoList, DbError> =>
  listReposEffect(db, accountId, undefined, removedOnly).pipe(Effect.map((repos) => ({ repos })));

const heldRepoPlacesEffect = (db: AppDbType & Pick<TenantDbType, "execute">, env: FreeSwitch, accountId: string) =>
  holdFreePlacesEffect(db, env, accountId).pipe(Effect.map(repoPlacesOf));

export const restoreRepoSvc = (
  env: FreeSwitch,
  db: AppDbType & Pick<TenantDbType, "execute">,
  accountId: string,
  repoId: string,
  userId: string,
  masterKey?: string,
): Effect.Effect<RepoDetail, NotFound | Conflict | DbError> =>
  heldRepoPlacesEffect(db, env, accountId).pipe(
    Effect.flatMap((places) => restoreRepoEffect(db, accountId, repoId, userId, places)),
    Effect.flatMap(() => getRepoSvc(db, accountId, repoId, masterKey)),
  );

export const getRepoSvc = (
  db: AppDbType,
  accountId: string,
  repoId: string,
  masterKey?: string,
): Effect.Effect<RepoDetail, NotFound | DbError> =>
  Effect.gen(function* () {
    const repo = yield* getRepoEffect(db, accountId, repoId);
    const page = yield* scanReads(db, masterKey).list(accountId, REPOS_HISTORY_LIMIT, undefined, { repoId });
    const branches = yield* listRepoBranchesEffect(db, accountId, repoId);
    return { ...repo, history: page.scans, branches };
  });

export const listRepoFindingsSvc = (
  db: AppDbType,
  accountId: string,
  repoId: string,
  query: RepoFindingsQuery,
  masterKey?: string,
): Effect.Effect<RepoFindingList, NotFound | DbError> =>
  Effect.gen(function* () {
    const unsealer = yield* unsealerEffect(db, masterKey, accountId);
    const repo = yield* getRepoEffect(db, accountId, repoId);
    const wantedName = query.branch ?? repo.defaultBranch;
    const branch = wantedName
      ? (yield* listBranchesEffect(db, accountId, repoId)).find((item) => item.name === wantedName)
      : undefined;
    if (query.branch && !branch) return yield* new NotFound({ message: "Branch not found" });
    const all = branch ? ((yield* repoFindingsEffect(db, accountId, branch.id, unsealer)).get(branch.id) ?? []) : [];
    const wanted = all
      .filter((finding) => (query.state ? finding.state === query.state : true))
      .filter((finding) => (query.severity ? finding.severity === query.severity : true))
      .filter((finding) => (query.triage ? (finding.triage?.status ?? "open") === query.triage : true))
      .toSorted(
        (a, b) =>
          severityRank(a.severity) - severityRank(b.severity) ||
          a.firstSeenScanId.localeCompare(b.firstSeenScanId) ||
          a.fingerprint.localeCompare(b.fingerprint),
      );
    const offset = query.cursor ? Number(query.cursor) : 0;
    const end = offset + query.limit;
    return { findings: wanted.slice(offset, end), nextCursor: wanted.length > end ? String(end) : null };
  });

export const scanDiffSvc = (
  db: AppDbType,
  accountId: string,
  scanId: string,
  unsealer: Effect.Effect<Unsealer, DbError>,
): Effect.Effect<ScanDiff, NotFound | Invalid | DbError | ExternalError> =>
  Effect.flatMap(unsealer, (opened) => scanDiffEffect(db, accountId, scanId, opened));

export const withCommitTotalsSvc = (
  db: AppDbType,
  accountId: string,
  scan: ScanStatus,
): Effect.Effect<ScanStatus, DbError> =>
  scan.status === "succeeded" && !scan.verifyOnly
    ? commitTotalsEffect(db, accountId, scan).pipe(Effect.map((commitTotals) => ({ ...scan, commitTotals })))
    : Effect.succeed(scan);

const branchNamesOf = (names: string[]): Effect.Effect<string[], Invalid> =>
  Effect.forEach(names, (name) => {
    const normalized = normalizeBranchName(name);
    if (normalized === null) return Effect.fail(new Invalid({ message: `"${name}" is not a branch name` }));
    return isCommitId(normalized)
      ? Effect.fail(new Invalid({ message: `"${name}" is a commit, not a branch: scan it with ref` }))
      : Effect.succeed(normalized);
  });

export const addRepoSvc = (
  env: FreeSwitch,
  db: AppTxDbType & Pick<TenantDbType, "execute">,
  accountId: string,
  body: AddRepoBody,
  masterKey?: string,
): Effect.Effect<RepoDetail, Invalid | Conflict | NotFound | DbError> =>
  Effect.gen(function* () {
    const fixed = sourceProviderOf(body.provider ?? DEFAULT_SOURCE_PROVIDER_ID).fixedBranch;
    const names = fixed === null ? yield* branchNamesOf(body.branches ?? []) : [fixed];
    const places = yield* heldRepoPlacesEffect(db, env, accountId);
    const repoId = yield* addRepoEffect(db, accountId, body.repo, names, body.provider, places);
    return yield* getRepoSvc(db, accountId, repoId, masterKey);
  });

export const addBranchSvc = (
  db: AppTxDbType,
  accountId: string,
  repoId: string,
  body: AddBranchBody,
): Effect.Effect<RepoBranchList, Invalid | Conflict | NotFound | DbError> =>
  Effect.gen(function* () {
    const [name] = yield* branchNamesOf([body.name]);
    yield* addBranchesEffect(db, accountId, repoId, [name]);
    return { branches: yield* listRepoBranchesEffect(db, accountId, repoId) };
  });
