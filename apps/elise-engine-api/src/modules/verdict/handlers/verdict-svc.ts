import { Effect } from "effect";
import type { Verdict } from "@repo/contracts/elise";
import type { AppDbType } from "#/lib/db-connection";
import { NotFound, type DbError } from "#/lib/effect-query";
import { getRepoEffect } from "#/modules/repos/queries";
import { unsealerEffect } from "#/modules/sealed-data";
import { commitEvidenceEffect } from "#/modules/verdict/queries";
import { judgeCommit } from "#/modules/verdict/utils";

export const verdictSvc = (
  db: AppDbType,
  accountId: string,
  repoId: string,
  commit: string,
  now: Date,
  masterKey?: string,
): Effect.Effect<Verdict, NotFound | DbError> =>
  Effect.gen(function* () {
    const repo = yield* getRepoEffect(db, accountId, repoId);
    if (repo.removedAt) return yield* new NotFound({ message: "Repo not found" });
    const unsealer = yield* unsealerEffect(db, masterKey, accountId);
    const evidence = yield* commitEvidenceEffect(db, accountId, repoId, commit, unsealer);
    return judgeCommit({ commit, ...evidence, now });
  });
