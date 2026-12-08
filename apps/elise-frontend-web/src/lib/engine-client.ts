import type { Effect } from "effect";
import {
  ENGINE_TIMEOUT_MS,
  ENGINE_UPLOAD_TIMEOUT_MS,
  engineFetchEffect,
  engineJsonEffect,
  jsonPost,
  type Engine,
  type EngineAuth,
  type EngineFailureTag,
  type EngineInit,
  type Parser,
} from "#/lib/engine-effect";
import { runEngine } from "#/lib/run-engine";

export { ENGINE_TIMEOUT_MS, ENGINE_UPLOAD_TIMEOUT_MS, jsonPost, type EngineAuth, type EngineInit };

export const runLegacy = <A>(effect: Effect.Effect<A, EngineFailureTag, Engine>): Promise<A> => runEngine(effect);

export const engineFetch = (path: string, init: EngineInit = {}, auth: EngineAuth = {}) =>
  runLegacy(engineFetchEffect(path, init, auth));

export const engineJson = <T>(
  schema: Parser<T>,
  path: string,
  init: EngineInit = {},
  auth: EngineAuth = {},
): Promise<T> => runLegacy(engineJsonEffect(schema, path, init, auth));
