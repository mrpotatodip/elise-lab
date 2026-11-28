import { Effect } from "effect";
import { Invalid, NotFound, type Conflict, type DbError } from "#/lib/effect-query";
import type {
  RepoBranchList,
  RepoDetail,
  RepoFindingList,
  RepoFindingsQuery,
  RepoList,
  ScanDiff,
} from "@repo/contracts/elise";
import type { AppDbType, AppTxDbType } from "#/lib/db-connection";
import { DEMO_NOT_ADDABLE } from "#/modules/demo/constants";
import { demoFixture, isDemoRepoAddress } from "#/modules/demo/utils";
import { scanReads } from "#/modules/scan-ledger";
import { REPOS_HISTORY_LIMIT } from "#/modules/repos/constants";
import { addBranchesEffect, isCommitId, listBranchesEffect, normalizeBranchName } from "#/modules/branches";
import {
  addRepoEffect,
  getRepoEffect,
  listRepoBranchesEffect,
  listReposEffect,
  repoFindingsEffect,
  restoreRepoEffect,
  scanDiffEffect,
} from "#/modules/repos/queries";
import type { AddBranchBody, AddRepoBody } from "#/modules/repos/schemas";
import { severityRank } from "#/modules/repos/utils";
import { unsealerEffect } from "#/modules/sealed-data";
import { DEFAULT_SOURCE_PROVIDER_ID, sourceProviderOf } from "#/providers/registry";

export const listReposSvc = (db: AppDbType, accountId: string, removedOnly = false): Effect.Effect<RepoList, DbError> =>
  listReposEffect(db, accountId, undefined, removedOnly).pipe(Effect.map((repos) => ({ repos })));

export const restoreRepoSvc = (
  db: AppDbType,
  accountId: string,
  repoId: string,
  userId: string,
  masterKey?: string,
): Effect.Effect<RepoDetail, NotFound | Conflict | DbError> =>
  restoreRepoEffect(db, accountId, repoId, userId).pipe(
    Effect.flatMap(() => getRepoSvc(db, accountId, repoId, masterKey)),
  );

// -----
// The repo with its branches and its newest scans, each with
// the commit it read and the counts of what it found.
// -----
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
    const demo = repo.isDemo ? yield* Effect.try(() => demoFixture()).pipe(Effect.orDie) : null;
    return { ...repo, history: page.scans, branches, demoApp: demo?.repoUrl === repo.url ? demo.app : undefined };
  });

// -----
// One more than asked tells whether another page exists;
// the cursor is the next offset. Worst first, then the
// ones seen longest ago. The branch is the one asked for,
// else the default; a repo with neither has no problems yet.
// -----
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
  masterKey?: string,
): Effect.Effect<ScanDiff, NotFound | Invalid | DbError> =>
  Effect.flatMap(unsealerEffect(db, masterKey, accountId), (unsealer) =>
    scanDiffEffect(db, accountId, scanId, unsealer),
  );

const branchNamesOf = (names: string[]): Effect.Effect<string[], Invalid> =>
  Effect.forEach(names, (name) => {
    const normalized = normalizeBranchName(name);
    if (normalized === null) return Effect.fail(new Invalid({ message: `"${name}" is not a branch name` }));
    return isCommitId(normalized)
      ? Effect.fail(new Invalid({ message: `"${name}" is a commit, not a branch: scan it with ref` }))
      : Effect.succeed(normalized);
  });

// -----
// Add a repo (and the branches to track) without scanning it.
// Adding a repo that is already there changes nothing but
// adds the branches named. An upload app gets its one hidden
// Branch instead, and adding it again finds the same app.
// -----
export const addRepoSvc = (
  db: AppTxDbType,
  accountId: string,
  body: AddRepoBody,
  masterKey?: string,
): Effect.Effect<RepoDetail, Invalid | Conflict | NotFound | DbError> =>
  Effect.gen(function* () {
    if (isDemoRepoAddress(body.repo, body.provider)) return yield* new Invalid({ message: DEMO_NOT_ADDABLE });
    const fixed = sourceProviderOf(body.provider ?? DEFAULT_SOURCE_PROVIDER_ID).fixedBranch;
    const names = fixed === null ? yield* branchNamesOf(body.branches ?? []) : [fixed];
    const repoId = yield* addRepoEffect(db, accountId, body.repo, names, body.provider);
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
