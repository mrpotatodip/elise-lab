import { Effect } from "effect";
import type { SourcePull, SourcePullScanStarted } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import { Conflict, Forbidden, Invalid, NotFound, type DbError, type ExternalError } from "#/lib/effect-query";
import {
  SOURCE_PULL_FORK_REFUSED,
  SOURCE_PULL_NOT_FOUND,
  SOURCE_PULL_START_FORBIDDEN,
  SOURCE_SCAN_TEXT,
} from "#/modules/source-app/constants";
import {
  dropHeadClaimsEffect,
  findKnownPullEffect,
  findRepoCheckEffect,
  newestPullScanEffect,
} from "#/modules/source-app/queries";
import type { KnownPull, PullKey, PullScanRun, PullStatusStores, RepoCheckRow } from "#/modules/source-app/types";
import { beginPullScanSvc, stopLiveScansSvc } from "./pull-request-svc";
import { pullResultSvc } from "./pull-status-svc";

const ownerCheckEffect = (
  db: AppDbType,
  key: PullKey,
): Effect.Effect<{ known: KnownPull; check: RepoCheckRow | null }, NotFound | DbError> =>
  Effect.gen(function* () {
    const known = yield* findKnownPullEffect(db, key);
    if (known === null || known.closed) return yield* new NotFound({ message: SOURCE_PULL_NOT_FOUND });
    return { known, check: yield* findRepoCheckEffect(db, key.tenantId, key.installId, key.repo) };
  });

const mayStart = (check: RepoCheckRow | null, userId: string): check is RepoCheckRow =>
  check !== null && check.enabled && check.ownerUserId === userId;

export const getSourcePullSvc = (
  db: AppDbType,
  stores: PullStatusStores,
  userId: string,
  key: PullKey,
): Effect.Effect<SourcePull, NotFound | DbError> =>
  Effect.gen(function* () {
    const { known, check } = yield* ownerCheckEffect(db, key);
    const newest = yield* newestPullScanEffect(db, key);
    const result =
      newest === null ? null : yield* pullResultSvc(db, stores, key.tenantId, newest.scanId, known.headSha);
    return {
      installId: key.installId,
      repo: key.repo,
      prNumber: key.prNumber,
      headSha: known.headSha,
      headRepo: known.headRepo,
      sameRepo: known.sameRepo,
      draft: known.draft,
      checkEnabled: check?.enabled ?? false,
      canStart: known.sameRepo && mayStart(check, userId),
      scan:
        newest === null
          ? null
          : { scanId: newest.scanId, status: newest.status, text: SOURCE_SCAN_TEXT[newest.status] },
      result,
    };
  });

export const startSourcePullScanSvc = (
  run: PullScanRun,
  userId: string,
  key: PullKey,
): Effect.Effect<SourcePullScanStarted, NotFound | Forbidden | Invalid | Conflict | DbError | ExternalError> =>
  Effect.gen(function* () {
    const { known, check } = yield* run.tenant((db) => ownerCheckEffect(db, key));
    if (!mayStart(check, userId)) return yield* new Forbidden({ message: SOURCE_PULL_START_FORBIDDEN });
    if (!known.sameRepo) return yield* new Invalid({ message: SOURCE_PULL_FORK_REFUSED });
    yield* stopLiveScansSvc(run, key);
    yield* run.tenant((db) => dropHeadClaimsEffect(db, key, known));
    const started = yield* beginPullScanSvc(
      run,
      key,
      check,
      { scanRepo: key.repo, headSha: known.headSha, headRef: known.headRef, baseRef: known.baseRef },
      userId,
    );
    if (started === null) return yield* new Conflict({ message: "A Scan of this pull request is already starting" });
    if ("refused" in started) return yield* new Invalid({ message: started.refused });
    return { scanId: started.scanId };
  });
