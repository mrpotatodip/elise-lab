import { Effect } from "effect";
import type { HandoverFile } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import type { DbError } from "#/lib/effect-query";
import { OPEN_PROBLEMS_LIMIT } from "#/modules/decided-problems/constants";
import {
  decidedBranchIdEffect,
  decidedProblemsEffect,
  fixCheckBranchEffect,
  openProblemsEffect,
  saveFixCheckProblemsEffect,
} from "#/modules/decided-problems/queries";
import { unsealerEffect } from "#/modules/sealed-data";
import { decidedProblemsHandover, isInFolders, openProblemsHandover } from "#/modules/decided-problems/utils";

export const handoverFilesSvc = (
  db: AppDbType,
  tenantId: string,
  repoUrl: string,
  ref: string | undefined,
  masterKey?: string,
): Effect.Effect<HandoverFile[], DbError> =>
  Effect.gen(function* () {
    const branchId = yield* decidedBranchIdEffect(db, tenantId, repoUrl, ref);
    if (branchId === null) return [];
    const unsealer = yield* unsealerEffect(db, masterKey, tenantId);
    const decided = yield* decidedProblemsEffect(db, tenantId, branchId, undefined, unsealer);
    const open = yield* openProblemsEffect(db, tenantId, branchId, undefined, unsealer);
    return [...decidedProblemsHandover(decided), ...openProblemsHandover(open)];
  });

export const scanHandoverFilesSvc = (
  db: AppDbType,
  tenantId: string,
  scan: {
    scanId: string;
    repoUrl: string;
    ref: string | undefined;
    folders: readonly string[] | undefined;
    named?: readonly string[];
  },
  masterKey?: string,
): Effect.Effect<HandoverFile[], DbError> =>
  Effect.gen(function* () {
    const fixCheck = yield* fixCheckBranchEffect(db, tenantId, scan.scanId);
    if (fixCheck === null) return yield* handoverFilesSvc(db, tenantId, scan.repoUrl, scan.ref, masterKey);
    const { branchId } = fixCheck;
    if (branchId === null) return [];
    const unsealer = yield* unsealerEffect(db, masterKey, tenantId);
    const decided = yield* decidedProblemsEffect(db, tenantId, branchId, undefined, unsealer);
    const everyOpen = yield* openProblemsEffect(db, tenantId, branchId, Number.POSITIVE_INFINITY, unsealer);
    const { named } = scan;
    const open = named ? everyOpen.filter(({ fingerprint }) => named.includes(fingerprint)) : everyOpen;
    const handed = open.filter(({ file }) => isInFolders(file, scan.folders)).slice(0, OPEN_PROBLEMS_LIMIT);
    const given = new Set(handed.map(({ fingerprint }) => fingerprint));
    yield* saveFixCheckProblemsEffect(
      db,
      tenantId,
      scan.scanId,
      open.map(({ fingerprint }) => ({ fingerprint, given: given.has(fingerprint) })),
    );
    return [...decidedProblemsHandover(decided), ...openProblemsHandover(handed)];
  });
