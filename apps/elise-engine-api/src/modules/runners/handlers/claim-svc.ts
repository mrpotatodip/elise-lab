import { Effect } from "effect";
import { toDbError, type DbError, type ExternalError } from "#/lib/effect-query";
import type { RunnerClaim, RunnerClaimRequest } from "#/modules/runners/types";
import { claimSourcesOf } from "#/modules/runners/utils";
import { claimJobSvc } from "./job-svc";
import { noteReadSvc, waitingNoteSvc } from "./mailbox-svc";
import { markRunnerSeenSvc } from "./runner-svc";

export const claimSvc = (request: RunnerClaimRequest): Effect.Effect<RunnerClaim, DbError | ExternalError> =>
  Effect.gen(function* () {
    const { mailbox } = request;
    const sources = claimSourcesOf(request.sources);
    const note = yield* waitingNoteSvc(mailbox, sources);
    if (note === null) {
      yield* markRunnerSeenSvc(mailbox, Date.now());
      return { known: true as const, job: null };
    }
    const runner = yield* Effect.tryPromise({ try: request.identify, catch: toDbError });
    if (runner === null) return { known: false as const };
    yield* markRunnerSeenSvc(mailbox, Date.now());
    const job = yield* claimJobSvc(
      request.db(),
      mailbox,
      runner.runnerId,
      sources,
      request.previousMaps,
      request.masterKey,
      request.scanId,
      request.ownModel,
    );
    if (job === null && request.scanId === undefined) yield* noteReadSvc(mailbox, note, sources);
    return { known: true as const, job };
  });
