import { Effect } from "effect";
import type { ScanStateValue, SourcePull, SourcePullScanStarted } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import { Conflict, Forbidden, Invalid, NotFound, type DbError, type ExternalError } from "#/lib/effect-query";
import {
  SOURCE_PULL_HEAD_UNKNOWN,
  SOURCE_PULL_NOT_FOUND,
  SOURCE_PULL_START_FORBIDDEN,
} from "#/modules/source-app/constants";
import {
  dropHeadClaimsEffect,
  findKnownPullEffect,
  findRepoCheckEffect,
  newestPullScanEffect,
  type KnownPull,
  type PullKey,
  type RepoCheckRow,
} from "#/modules/source-app/queries";
import { beginPullScanSvc, stopLiveScansSvc, type PullScanRun } from "./pull-request-svc";

const SCAN_TEXT = {
  queued: "Waiting for the Runner to take the Scan",
  running: "The Scan is running",
  succeeded: "The Scan finished. Open it to see the result",
  failed: "The Scan failed, so this pull request was not read",
  stopped: "The Scan was stopped, so this pull request was not read",
} satisfies Record<ScanStateValue, string>;

const ownerCheckEffect = (
  db: AppDbType,
  key: PullKey,
): Effect.Effect<{ known: KnownPull; check: RepoCheckRow | null }, NotFound | DbError> =>
  Effect.gen(function* () {
    const known = yield* findKnownPullEffect(db, key);
    if (known === null) return yield* new NotFound({ message: SOURCE_PULL_NOT_FOUND });
    return { known, check: yield* findRepoCheckEffect(db, key.tenantId, key.installId, key.repo) };
  });

const mayStart = (check: RepoCheckRow | null, userId: string): check is RepoCheckRow =>
  check !== null && check.enabled && check.ownerUserId === userId;

export const getSourcePullSvc = (
  db: AppDbType,
  userId: string,
  key: PullKey,
): Effect.Effect<SourcePull, NotFound | DbError> =>
  Effect.gen(function* () {
    const { known, check } = yield* ownerCheckEffect(db, key);
    const newest = yield* newestPullScanEffect(db, key);
    return {
      installId: key.installId,
      repo: key.repo,
      prNumber: key.prNumber,
      headSha: known.headSha,
      headRepo: known.headRepo,
      sameRepo: known.sameRepo,
      draft: known.draft,
      checkEnabled: check?.enabled ?? false,
      canStart: mayStart(check, userId),
      scan: newest === null ? null : { scanId: newest.scanId, status: newest.status, text: SCAN_TEXT[newest.status] },
    };
  });

export const startSourcePullScanSvc = (
  run: PullScanRun,
  userId: string,
  key: PullKey,
): Effect.Effect<SourcePullScanStarted, NotFound | Forbidden | Invalid | Conflict | DbError | ExternalError> =>
  Effect.gen(function* () {
    const { known, check } = yield* ownerCheckEffect(run.db, key);
    if (!mayStart(check, userId)) return yield* new Forbidden({ message: SOURCE_PULL_START_FORBIDDEN });
    const scanRepo = known.sameRepo ? key.repo : known.headRepo;
    if (scanRepo === null) return yield* new Invalid({ message: SOURCE_PULL_HEAD_UNKNOWN });
    yield* stopLiveScansSvc(run, key);
    yield* dropHeadClaimsEffect(run.db, key, known);
    const started = yield* beginPullScanSvc(run, key, check, {
      scanRepo,
      headSha: known.headSha,
      headRef: known.headRef,
      baseRef: known.baseRef,
    });
    if (started === null) return yield* new Conflict({ message: "A Scan of this pull request is already starting" });
    if ("refused" in started) return yield* new Invalid({ message: started.refused });
    return { scanId: started.scanId };
  });
