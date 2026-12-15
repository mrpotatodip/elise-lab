import { Effect } from "effect";
import type { FindingList, FindingsQuery, FindingTriage, FindingTriageBody } from "@repo/contracts/elise";
import type { AppDbType, TenantDbType } from "#/lib/db-connection";
import { Forbidden, Invalid, NotFound, type DbError, type ExternalError } from "#/lib/effect-query";
import { attachCrossChecksEffect } from "#/modules/cross-check";
import { sealerEffect, unsealerEffect } from "#/modules/sealed-data";
import {
  defaultBranchScannedEffect,
  findingRepoIdEffect,
  listFindingsEffect,
  setTriageEffect,
} from "#/modules/findings/queries";

export const listFindingsSvc = (
  db: AppDbType,
  accountId: string,
  query: FindingsQuery,
  masterKey: string | undefined,
  withCrossCheck = false,
): Effect.Effect<FindingList, DbError | ExternalError> =>
  Effect.gen(function* () {
    const unsealer = yield* unsealerEffect(db, masterKey, accountId);
    const rows = yield* listFindingsEffect(db, accountId, query, unsealer);
    const hasMore = rows.length > query.limit;
    const offset = query.cursor ? Number(query.cursor) : 0;
    const shown = rows.slice(0, query.limit);
    const page = {
      findings: withCrossCheck ? yield* attachCrossChecksEffect(db, accountId, shown, unsealer) : shown,
      nextCursor: hasMore ? String(offset + query.limit) : null,
    };
    if (query.scanId) return page;
    const scanned = rows.length > 0 || (yield* defaultBranchScannedEffect(db, accountId, query.repo));
    return { ...page, scanned };
  });

export const setFindingTriageSvc = (
  db: TenantDbType,
  accountId: string,
  body: FindingTriageBody,
  userId: string | undefined,
  masterKey: string | undefined,
): Effect.Effect<FindingTriage, NotFound | Forbidden | Invalid | ExternalError | DbError> =>
  Effect.gen(function* () {
    const repoId = yield* findingRepoIdEffect(db, accountId, body.repo, body.fingerprint);
    if (!repoId) return yield* new NotFound({ message: "Finding not found" });
    const sealer = yield* sealerEffect(db, masterKey, accountId);
    return yield* setTriageEffect(db, accountId, repoId, body, userId, new Date(), sealer);
  });
