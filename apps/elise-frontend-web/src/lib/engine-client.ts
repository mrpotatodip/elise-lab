import { Cause, Exit, Option, type Effect } from "effect";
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
import { failureForBrowser, runEngineExit } from "#/lib/run-engine";

export { ENGINE_TIMEOUT_MS, ENGINE_UPLOAD_TIMEOUT_MS, type EngineAuth, type EngineInit };

export async function runLegacy<A>(effect: Effect.Effect<A, EngineFailureTag, Engine>): Promise<A> {
  const exit = await runEngineExit(effect);
  if (Exit.isSuccess(exit)) return exit.value;
  const failure = Cause.failureOption(exit.cause);
  throw Option.isSome(failure) ? failureForBrowser(failure.value) : Cause.squash(exit.cause);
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
