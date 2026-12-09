import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpServer } from "@effect/platform";
import {
  AddChefTicketBodySchema,
  AddChefTicketResponseSchema,
  ChefActionBodySchema,
  ChefFailureResponseSchema,
  type ChefFailureCodeValue,
  ChefHelpersResponseSchema,
  CHEF_INSTRUCTIONS_KIND_VALUES,
  ChefInstructionsResponseSchema,
  SaveChefInstructionsBodySchema,
  ChefSessionListResponseSchema,
  ChefSessionResponseSchema,
  ChefTokensResponseSchema,
  CreateChefTokenBodySchema,
  CreateChefTokenResponseSchema,
  ReopenChefDecisionBodySchema,
  StartChefSessionBodySchema,
  StartChefSessionResponseSchema,
  SubmitChefRoundBodySchema,
} from "@repo/contracts/chef";
import { Effect, Layer, Schema } from "effect";
import type { ChefDeps } from "#/deps";
import { type ChefFailure, type DbError, dbErrorsAreDefects } from "#/errors";
import { reopenFromPageSvc, sendActionSvc } from "#/modules/action/action-services";
import { confirmNoDocsSvc } from "#/modules/doc/doc-services";
import { requestImportSvc } from "#/modules/doc/import-request-services";
import { listHelpersSvc } from "#/modules/helper/helper-services";
import {
  listInstructionsSvc,
  resetInstructionsSvc,
  saveInstructionsSvc,
} from "#/modules/instructions/instructions-services";
import {
  listSessionsSvc,
  readSessionSvc,
  startHelperSessionSvc,
  submitRoundSvc,
} from "#/modules/session/session-services";
import { listTokensEffect } from "#/modules/token/token-queries";
import { addTicketSvc } from "#/modules/ticket/ticket-services";
import { createTokenSvc, revokeTokenSvc } from "#/modules/token/token-services";

export const failureOf = <Code extends ChefFailureCodeValue>(code: Code) =>
  Schema.Struct({
    ...ChefFailureResponseSchema.fields,
    error: Schema.Struct({ code: Schema.Literal(code), message: Schema.String }),
  });

const session = HttpApiGroup.make("session")
  .add(HttpApiEndpoint.get("list", "/sessions").addSuccess(ChefSessionListResponseSchema))
  .add(
    HttpApiEndpoint.get("read", "/sessions/:sessionId")
      .setPath(Schema.Struct({ sessionId: Schema.UUID }))
      .addSuccess(ChefSessionResponseSchema),
  )
  .add(
    HttpApiEndpoint.post("submit", "/sessions/:sessionId/rounds/:round/submit")
      .setPath(Schema.Struct({ sessionId: Schema.UUID, round: Schema.NumberFromString }))
      .setPayload(SubmitChefRoundBodySchema)
      .addSuccess(Schema.Struct({ data: Schema.Struct({ round: Schema.Int }), error: Schema.Null })),
  )
  .add(
    HttpApiEndpoint.post("reopen", "/sessions/:sessionId/decisions/reopen")
      .setPath(Schema.Struct({ sessionId: Schema.UUID }))
      .setPayload(ReopenChefDecisionBodySchema)
      .addSuccess(Schema.Struct({ data: Schema.Struct({ id: Schema.String }), error: Schema.Null })),
  )
  .add(
    HttpApiEndpoint.post("act", "/sessions/:sessionId/actions")
      .setPath(Schema.Struct({ sessionId: Schema.UUID }))
      .setPayload(ChefActionBodySchema)
      .addSuccess(Schema.Struct({ data: Schema.Struct({ action: Schema.String }), error: Schema.Null })),
  )
  .add(
    HttpApiEndpoint.post("noDocs", "/sessions/:sessionId/docs/none")
      .setPath(Schema.Struct({ sessionId: Schema.UUID }))
      .addSuccess(Schema.Struct({ data: Schema.Struct({ imported: Schema.Boolean }), error: Schema.Null })),
  )
  .add(
    HttpApiEndpoint.post("importDocs", "/sessions/:sessionId/docs/import")
      .setPath(Schema.Struct({ sessionId: Schema.UUID }))
      .addSuccess(Schema.Struct({ data: Schema.Struct({ imported: Schema.Boolean }), error: Schema.Null })),
  )
  .add(
    HttpApiEndpoint.post("addTicket", "/sessions/:sessionId/tickets")
      .setPath(Schema.Struct({ sessionId: Schema.UUID }))
      .setPayload(AddChefTicketBodySchema)
      .addSuccess(AddChefTicketResponseSchema),
  )
  .add(
    HttpApiEndpoint.post("start", "/sessions")
      .setPayload(StartChefSessionBodySchema)
      .addSuccess(StartChefSessionResponseSchema),
  );

const helper = HttpApiGroup.make("helper").add(
  HttpApiEndpoint.get("list", "/helpers").addSuccess(ChefHelpersResponseSchema),
);

const token = HttpApiGroup.make("token")
  .add(HttpApiEndpoint.get("list", "/tokens").addSuccess(ChefTokensResponseSchema))
  .add(
    HttpApiEndpoint.post("create", "/tokens")
      .setPayload(CreateChefTokenBodySchema)
      .addSuccess(CreateChefTokenResponseSchema),
  )
  .add(
    HttpApiEndpoint.post("revoke", "/tokens/:tokenId/revoke")
      .setPath(Schema.Struct({ tokenId: Schema.UUID }))
      .addSuccess(Schema.Struct({ data: Schema.Struct({ id: Schema.UUID }), error: Schema.Null })),
  );

const InstructionsPath = Schema.Struct({ kind: Schema.Literal(...CHEF_INSTRUCTIONS_KIND_VALUES) });
const InstructionsKindResponse = Schema.Struct({
  data: Schema.Struct({ kind: Schema.String }),
  error: Schema.Null,
});

const instructions = HttpApiGroup.make("instructions")
  .add(HttpApiEndpoint.get("list", "/instructions").addSuccess(ChefInstructionsResponseSchema))
  .add(
    HttpApiEndpoint.post("save", "/instructions/:kind")
      .setPath(InstructionsPath)
      .setPayload(SaveChefInstructionsBodySchema)
      .addSuccess(InstructionsKindResponse),
  )
  .add(
    HttpApiEndpoint.post("reset", "/instructions/:kind/reset")
      .setPath(InstructionsPath)
      .addSuccess(InstructionsKindResponse),
  );

const pageApi = HttpApi.make("chef-page")
  .add(session)
  .add(instructions)
  .add(helper)
  .add(token)
  .addError(failureOf("NOT_FOUND"), { status: 404 })
  .addError(failureOf("CONFLICT"), { status: 409 })
  .addError(failureOf("INVALID"), { status: 400 });

const failureBody = <Code extends ChefFailureCodeValue>(code: Code, message: string) => ({
  data: null,
  error: { code, message },
});

const toFailureBody = (failure: ChefFailure) => {
  switch (failure._tag) {
    case "NotFound":
      return failureBody("NOT_FOUND", failure.message);
    case "Conflict":
      return failureBody("CONFLICT", failure.message);
    case "Invalid":
      return failureBody("INVALID", failure.message);
  }
};

export const forPage = <A>(effect: Effect.Effect<A, ChefFailure | DbError>) =>
  effect.pipe(
    dbErrorsAreDefects,
    Effect.map((data) => ({ data, error: null })),
    Effect.mapError(toFailureBody),
  );

export const pageWebHandler = (deps: ChefDeps) =>
  HttpApiBuilder.toWebHandler(
    Layer.mergeAll(
      HttpApiBuilder.api(pageApi).pipe(
        Layer.provide([
          HttpApiBuilder.group(pageApi, "session", (handlers) =>
            handlers
              .handle("list", () => forPage(listSessionsSvc(deps)))
              .handle("read", ({ path }) => forPage(readSessionSvc(deps, path.sessionId)))
              .handle("reopen", ({ path, payload }) => forPage(reopenFromPageSvc(deps, path.sessionId, payload.id)))
              .handle("act", ({ path, payload }) => forPage(sendActionSvc(deps, path.sessionId, payload)))
              .handle("submit", ({ path, payload }) =>
                forPage(submitRoundSvc(deps, path.sessionId, path.round, payload)),
              )
              .handle("noDocs", ({ path }) => forPage(confirmNoDocsSvc(deps, path.sessionId)))
              .handle("importDocs", ({ path }) => forPage(requestImportSvc(deps, path.sessionId)))
              .handle("addTicket", ({ path, payload }) => forPage(addTicketSvc(deps, path.sessionId, payload)))
              .handle("start", ({ payload }) => forPage(startHelperSessionSvc(deps, payload))),
          ),
          HttpApiBuilder.group(pageApi, "instructions", (handlers) =>
            handlers
              .handle("list", () => forPage(listInstructionsSvc(deps)))
              .handle("save", ({ path, payload }) => forPage(saveInstructionsSvc(deps, path.kind, payload.body)))
              .handle("reset", ({ path }) => forPage(resetInstructionsSvc(deps, path.kind))),
          ),
          HttpApiBuilder.group(pageApi, "helper", (handlers) =>
            handlers.handle("list", () => forPage(listHelpersSvc(deps))),
          ),
          HttpApiBuilder.group(pageApi, "token", (handlers) =>
            handlers
              .handle("list", () => forPage(listTokensEffect(deps.db, deps.ownerPartyId)))
              .handle("create", ({ payload }) => forPage(createTokenSvc(deps, payload)))
              .handle("revoke", ({ path }) => forPage(revokeTokenSvc(deps, path.tokenId))),
          ),
        ]),
      ),
      HttpServer.layerContext,
    ),
  );
