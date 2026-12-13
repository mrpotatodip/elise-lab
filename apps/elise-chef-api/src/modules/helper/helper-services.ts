import {
  type ChefCodebase,
  type ChefHelper,
  type ChefInstructionsKindValue,
  type ChefJobKindValue,
} from "@repo/contracts/chef";
import { Effect, Option, Schema } from "effect";
import type { ChefDeps, HelperLine } from "#/deps";
import { Conflict, type DbError, type NotFound } from "#/errors";
import { countJobEffect, dropLostJobsEffect } from "#/modules/action/action-queries";
import { findCodebaseEffect, listContextsEffect } from "#/modules/doc/doc-queries";
import { receiveImportSvc } from "#/modules/doc/import-receive-services";
import { readInstructionsEffect } from "#/modules/instructions/instructions-queries";
import { helperConnectedSvc, helperProtocolSvc, sendToHelperSvc, tellSessionSvc } from "#/modules/line/line-services";
import { setAgentErrorEffect } from "#/modules/session/session-queries";
import { HelperMessageSchema } from "./helper-messages";
import { findHelperEffect, listHelpersEffect, saveCheckoutsEffect, upsertHelperEffect } from "./helper-queries";
import { helperTooOldFor, tooOldText } from "./utils/helper-protocol";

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
    if (message.type === "import_files" || message.type === "import_failed") {
      return yield* receiveImportSvc(deps, line.ownerPartyId, message);
    }
    const target = { sessionId: message.sessionId, helperId: line.helperId };
    yield* countJobEffect(deps.db, target, -1, message.type === "job_done");
    if (message.type === "job_failed") {
      yield* setAgentErrorEffect(deps.db, target, message.message.slice(0, AGENT_ERROR_MAX));
    }
    yield* tellSessionSvc(deps, message.sessionId);
  });

export const listHelpersSvc = (deps: ChefDeps): Effect.Effect<ChefHelper[], DbError> =>
  Effect.gen(function* () {
    const helpers = yield* listHelpersEffect(deps.db, deps.ownerPartyId);
    return yield* Effect.forEach(
      helpers,
      (helper) =>
        Effect.all({
          connected: helperConnectedSvc(deps, helper.id),
          protocol: helperProtocolSvc(deps, helper.id),
        }).pipe(Effect.map((line) => ({ ...helper, ...line }))),
      { concurrency: "unbounded" },
    );
  });

const reportsCheckoutSvc = (deps: ChefDeps, helperId: string, codebase: ChefCodebase) =>
  findHelperEffect(deps.db, deps.ownerPartyId, helperId).pipe(
    Effect.map(
      (helper) =>
        helper?.checkouts.some(({ path, remote }) => path === codebase.path && remote === codebase.remote) ?? false,
    ),
  );

const notReported = ({ path }: ChefCodebase) => `Your Mac no longer reports ${path} as this Codebase's checkout.`;

export const NO_AGENT = "No agent is connected. Start `elise chef run` on your Mac, then try again.";

export const requireAgentSvc = (
  deps: ChefDeps,
  helperId: string,
  codebase: ChefCodebase,
  kind: ChefJobKindValue = "job",
): Effect.Effect<void, Conflict | DbError> =>
  Effect.gen(function* () {
    if (!(yield* helperConnectedSvc(deps, helperId))) {
      return yield* new Conflict({ message: NO_AGENT });
    }
    if (helperTooOldFor(yield* helperProtocolSvc(deps, helperId)).includes(kind)) {
      return yield* new Conflict({ message: tooOldText(kind) });
    }
    if (!(yield* reportsCheckoutSvc(deps, helperId, codebase))) {
      return yield* new Conflict({ message: notReported(codebase) });
    }
  });

export type JobRequest = {
  helperId: string;
  sessionId: string;
  codebase: ChefCodebase;
  resume: boolean;
  message: string;
  kind?: ChefInstructionsKindValue;
  claimed?: boolean;
};

export const sendJobSvc = (
  deps: ChefDeps,
  { helperId, sessionId, codebase, resume, message, kind = "grill", claimed = false }: JobRequest,
): Effect.Effect<boolean, NotFound | DbError> =>
  Effect.gen(function* () {
    const instructions = yield* readInstructionsEffect(deps.db, deps.ownerPartyId, kind);
    const { id: codebaseId } = yield* findCodebaseEffect(deps.db, deps.ownerPartyId, sessionId);
    const glossaries = (yield* listContextsEffect(deps.db, codebaseId)).map(({ path }) => path);
    const target = { sessionId, helperId };
    const reported = yield* reportsCheckoutSvc(deps, helperId, codebase);
    yield* setAgentErrorEffect(deps.db, target, null);
    if (!claimed) yield* countJobEffect(deps.db, target, 1);
    const sent =
      reported &&
      (yield* sendToHelperSvc(deps, helperId, {
        type: "job",
        sessionId,
        resume,
        path: codebase.path,
        glossaries,
        instructions,
        message,
      }));
    if (!sent) {
      yield* countJobEffect(deps.db, target, -1);
      const why = reported ? "The agent disconnected before it got the job." : notReported(codebase);
      yield* setAgentErrorEffect(deps.db, target, why);
    }
    return sent;
  });
