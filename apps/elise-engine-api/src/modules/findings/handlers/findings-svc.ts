import { Effect } from "effect";
import type { FindingList, FindingsQuery, FindingTriage, FindingTriageBody } from "@repo/contracts/elise";
import type { AppDbType, TenantDbType } from "#/lib/db-connection";
import { Forbidden, Invalid, NotFound, type DbError, type ExternalError } from "#/lib/effect-query";
import { sealerEffect, unsealerEffect } from "#/modules/sealed-data";
import {
  defaultBranchScannedEffect,
  diffFindingRepoIdEffect,
  findingRepoIdEffect,
  listFindingsEffect,
  setTriageEffect,
  verifyOnlyScanEffect,
} from "#/modules/findings/queries";
import { FINDINGS_VERIFY_ONLY_MESSAGE } from "#/modules/findings/constants";
import type { DecisionMaker } from "#/modules/findings/types";

export const listFindingsSvc = (
  db: AppDbType,
  accountId: string,
  query: FindingsQuery,
  masterKey: string | undefined,
): Effect.Effect<FindingList, Invalid | DbError> =>
  Effect.gen(function* () {
    if (query.scanId && (yield* verifyOnlyScanEffect(db, accountId, query.scanId)))
      return yield* new Invalid({ message: FINDINGS_VERIFY_ONLY_MESSAGE(query.scanId) });
    const unsealer = yield* unsealerEffect(db, masterKey, accountId);
    const rows = yield* listFindingsEffect(db, accountId, query, unsealer);
    const hasMore = rows.length > query.limit;
    const offset = query.cursor ? Number(query.cursor) : 0;
    const page = {
      findings: rows.slice(0, query.limit),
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
  by: DecisionMaker,
  masterKey: string | undefined,
): Effect.Effect<FindingTriage, NotFound | Forbidden | Invalid | ExternalError | DbError> =>
  Effect.gen(function* () {
    const repoId =
      (yield* findingRepoIdEffect(db, accountId, body.repo, body.fingerprint)) ??
      (yield* diffFindingRepoIdEffect(db, accountId, body.repo, body.fingerprint));
    if (!repoId) return yield* new NotFound({ message: "Finding not found" });
    const sealer = yield* sealerEffect(db, masterKey, accountId);
    return yield* setTriageEffect(db, accountId, repoId, body, by, new Date(), sealer);
  });
