import { Cause, Exit, Option, type Effect } from "effect";
import { EngineFailure, isFreeLimitCode } from "#/lib/engine-failure";
import {
  ENGINE_TIMEOUT_MS,
  ENGINE_UPLOAD_TIMEOUT_MS,
  engineFetchEffect,
  engineJsonEffect,
  type Engine,
  type EngineAuth,
  type EngineFailureTag,
  type EngineInit,
  type Parser,
} from "#/lib/engine-effect";
import { runEngineExit } from "#/lib/run-engine";

export { ENGINE_TIMEOUT_MS, ENGINE_UPLOAD_TIMEOUT_MS, type EngineAuth, type EngineInit };

export class EngineError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "EngineError";
  }
}

const legacyError = (failure: EngineFailureTag) => {
  switch (failure._tag) {
    case "EngineTimeout":
      return new EngineError(failure.message, 504);
    case "EngineUnreachable":
      return failure.cause;
    case "EngineRefused":
      return isFreeLimitCode(failure.code)
        ? new EngineFailure("EngineRefused", failure.message, { status: failure.status, code: failure.code })
        : new EngineError(failure.message, failure.status, failure.code);
    case "ContractBroken":
      return new EngineError(failure.message, 502);
    case "NotSignedIn":
      return new EngineFailure("NotSignedIn", "Not signed in");
  }
};

export async function runLegacy<A>(effect: Effect.Effect<A, EngineFailureTag, Engine>): Promise<A> {
  const exit = await runEngineExit(effect);
  if (Exit.isSuccess(exit)) return exit.value;
  const failure = Cause.failureOption(exit.cause);
  throw Option.isSome(failure) ? legacyError(failure.value) : Cause.squash(exit.cause);
}

export const engineFetch = (path: string, init: EngineInit = {}, auth: EngineAuth = {}) =>
  runLegacy(engineFetchEffect(path, init, auth));

export const engineJson = <T>(
  schema: Parser<T>,
  path: string,
  init: EngineInit = {},
  auth: EngineAuth = {},
): Promise<T> => runLegacy(engineJsonEffect(schema, path, init, auth));

export const jsonPost = (body: string): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body,
});
