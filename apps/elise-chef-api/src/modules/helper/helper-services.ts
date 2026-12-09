import type { ChefHelper } from "@repo/contracts/chef";
import { Effect, Option, Schema } from "effect";
import type { ChefDeps, HelperLine } from "#/deps";
import type { DbError } from "#/errors";
import { countJobEffect, dropLostJobsEffect } from "#/modules/action/action-queries";
import { readInstructionsEffect } from "#/modules/instructions/instructions-queries";
import type { InstructionsKind } from "#/modules/instructions/instructions-text";
import { setAgentErrorEffect } from "#/modules/session/session-queries";
import { HelperMessageSchema } from "./helper-messages";
import { listHelpersEffect, saveCheckoutsEffect, upsertHelperEffect } from "./helper-queries";

const AGENT_ERROR_MAX = 2000;

const readMessage = Schema.decodeUnknownOption(HelperMessageSchema);

export const openHelperLineSvc = (
  deps: ChefDeps,
  line: HelperLine & { tokenId: string; name: string },
): Effect.Effect<boolean, DbError> =>
  upsertHelperEffect(deps.db, {
    id: line.helperId,
    ownerPartyId: line.ownerPartyId,
    tokenId: line.tokenId,
    name: line.name,
  });

export const helperMessageSvc = (deps: ChefDeps, line: HelperLine, text: string): Effect.Effect<void, DbError> =>
  Effect.gen(function* () {
    const message = Option.getOrUndefined(readMessage(text));
    if (!message) return;
    if (message.type === "checkouts") {
      if (message.running) yield* dropLostJobsEffect(deps.db, line.helperId, message.running);
      return yield* saveCheckoutsEffect(deps.db, line.helperId, message.checkouts);
    }
    const target = { sessionId: message.sessionId, helperId: line.helperId };
    yield* countJobEffect(deps.db, target, -1);
    if (message.type === "job_failed") {
      yield* setAgentErrorEffect(deps.db, target, message.message.slice(0, AGENT_ERROR_MAX));
    }
    yield* Effect.promise(() => deps.lines.changed(message.sessionId));
  });

export const listHelpersSvc = (deps: ChefDeps): Effect.Effect<ChefHelper[], DbError> =>
  Effect.gen(function* () {
    const helpers = yield* listHelpersEffect(deps.db, deps.ownerPartyId);
    return yield* Effect.promise(() =>
      Promise.all(helpers.map(async (helper) => ({ ...helper, connected: await deps.helpers.connected(helper.id) }))),
    );
  });

export type JobRequest = {
  helperId: string;
  sessionId: string;
  resume: boolean;
  path: string;
  message: string;
  kind?: InstructionsKind;
};

// A job is never queued: one that cannot be handed over now is shown as a failure.
export const sendJobSvc = (
  deps: ChefDeps,
  { helperId, kind = "grill", ...job }: JobRequest,
): Effect.Effect<boolean, DbError> =>
  Effect.gen(function* () {
    const instructions = yield* readInstructionsEffect(deps.db, deps.ownerPartyId, kind);
    const target = { sessionId: job.sessionId, helperId };
    yield* setAgentErrorEffect(deps.db, target, null);
    // Counted before it is sent, so a fast job_done cannot come first.
    yield* countJobEffect(deps.db, target, 1);
    const sent = yield* Effect.promise(() => deps.helpers.send(helperId, { type: "job", ...job, instructions }));
    if (!sent) {
      yield* countJobEffect(deps.db, target, -1);
      yield* setAgentErrorEffect(deps.db, target, "The agent disconnected before it got the job.");
    }
    return sent;
  });
