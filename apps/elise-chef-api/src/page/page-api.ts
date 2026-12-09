import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpServer } from "@effect/platform";
import {
  ChefFailureResponseSchema,
  type ChefFailureCodeValue,
  ChefSessionListResponseSchema,
  ChefSessionResponseSchema,
  ReopenChefDecisionBodySchema,
  SubmitChefRoundBodySchema,
} from "@repo/contracts/chef";
import { Effect, Layer, Schema } from "effect";
import type { ChefDeps } from "#/deps";
import { type ChefFailure, type DbError, dbErrorsAreDefects } from "#/errors";
import { reopenDecisionSvc } from "#/modules/decision/decision-services";
import { listSessionsSvc, readSessionSvc, submitRoundSvc } from "#/modules/session/session-services";

const failureOf = <Code extends ChefFailureCodeValue>(code: Code) =>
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
  .addError(failureOf("NOT_FOUND"), { status: 404 })
  .addError(failureOf("CONFLICT"), { status: 409 })
  .addError(failureOf("INVALID"), { status: 400 });

const pageApi = HttpApi.make("chef-page").add(session);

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

const forPage = <A>(effect: Effect.Effect<A, ChefFailure | DbError>) =>
  effect.pipe(
    dbErrorsAreDefects,
    Effect.map((data) => ({ data, error: null })),
    Effect.mapError(toFailureBody),
  );

export const pageWebHandler = (deps: ChefDeps) =>
  HttpApiBuilder.toWebHandler(
    Layer.mergeAll(
      HttpApiBuilder.api(pageApi).pipe(
        Layer.provide(
          HttpApiBuilder.group(pageApi, "session", (handlers) =>
            handlers
              .handle("list", () => forPage(listSessionsSvc(deps)))
              .handle("read", ({ path }) => forPage(readSessionSvc(deps, path.sessionId)))
              .handle("reopen", ({ path, payload }) =>
                forPage(reopenDecisionSvc(deps, path.sessionId, payload.id, null)),
              )
              .handle("submit", ({ path, payload }) =>
                forPage(submitRoundSvc(deps, path.sessionId, path.round, payload)),
              ),
          ),
        ),
      ),
      HttpServer.layerContext,
    ),
  );
