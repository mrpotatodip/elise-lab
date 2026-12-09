import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpServer } from "@effect/platform";
import {
  ChefFailureResponseSchema,
  type ChefFailureCodeValue,
  ChefHelpersResponseSchema,
  ChefSessionResponseSchema,
  ChefTokensResponseSchema,
  CreateChefTokenBodySchema,
  CreateChefTokenResponseSchema,
  StartChefSessionBodySchema,
  StartChefSessionResponseSchema,
  SubmitChefRoundBodySchema,
} from "@repo/contracts/chef";
import { Effect, Layer, Schema } from "effect";
import type { ChefDeps } from "#/deps";
import { type ChefFailure, type DbError, dbErrorsAreDefects } from "#/errors";
import { listHelpersSvc } from "#/modules/helper/helper-services";
import { readSessionSvc, startHelperSessionSvc, submitRoundSvc } from "#/modules/session/session-services";
import { listTokensEffect } from "#/modules/token/token-queries";
import { createTokenSvc, revokeTokenSvc } from "#/modules/token/token-services";

const failureOf = <Code extends ChefFailureCodeValue>(code: Code) =>
  Schema.Struct({
    ...ChefFailureResponseSchema.fields,
    error: Schema.Struct({ code: Schema.Literal(code), message: Schema.String }),
  });

const session = HttpApiGroup.make("session")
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

const pageApi = HttpApi.make("chef-page")
  .add(session)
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
        Layer.provide([
          HttpApiBuilder.group(pageApi, "session", (handlers) =>
            handlers
              .handle("read", ({ path }) => forPage(readSessionSvc(deps, path.sessionId)))
              .handle("submit", ({ path, payload }) =>
                forPage(submitRoundSvc(deps, path.sessionId, path.round, payload)),
              )
              .handle("start", ({ payload }) => forPage(startHelperSessionSvc(deps, payload))),
          ),
          HttpApiBuilder.group(pageApi, "helper", (handlers) =>
            handlers.handle("list", () => forPage(listHelpersSvc(deps))),
          ),
          HttpApiBuilder.group(pageApi, "token", (handlers) =>
            handlers
              .handle("list", () => forPage(listTokensEffect(deps.db, deps.ownerPartyId)))
              .handle("create", ({ payload }) => forPage(createTokenSvc(deps, payload.name)))
              .handle("revoke", ({ path }) => forPage(revokeTokenSvc(deps, path.tokenId))),
          ),
        ]),
      ),
      HttpServer.layerContext,
    ),
  );
