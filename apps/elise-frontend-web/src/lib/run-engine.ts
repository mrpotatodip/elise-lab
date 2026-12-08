import { isNotFound, isRedirect } from "@tanstack/react-router";
import { Cause, Effect, Exit, Layer, Option } from "effect";
import { EngineFailure } from "#/lib/engine-failure";
import { Engine, EngineLive, type EngineFailureTag } from "#/lib/engine-effect";
import { redactForLog } from "#/lib/redact-log";

export const BUG_MESSAGE = "Something went wrong. Try again.";
export const UNREACHABLE_MESSAGE = "Elise could not be reached. Try again.";
export const NOT_SIGNED_IN_MESSAGE = "Not signed in";

export const runEngineExit = <A, E>(effect: Effect.Effect<A, E, Engine>, engine: Layer.Layer<Engine> = EngineLive) =>
  Effect.runPromiseExit(Effect.provide(effect, engine));

export const failureForBrowser = (failure: EngineFailureTag): EngineFailure => {
  switch (failure._tag) {
    case "EngineTimeout":
      return new EngineFailure("EngineTimeout", failure.message);
    case "EngineUnreachable":
      return new EngineFailure("EngineUnreachable", UNREACHABLE_MESSAGE, { cause: failure.cause });
    case "EngineRefused":
      return new EngineFailure("EngineRefused", failure.message, { status: failure.status, code: failure.code });
    case "ContractBroken":
      return new EngineFailure("ContractBroken", failure.message);
    case "NotSignedIn":
      return new EngineFailure("NotSignedIn", NOT_SIGNED_IN_MESSAGE);
  }
};

export const valueOrThrow = <A>(exit: Exit.Exit<A, EngineFailureTag>): A => {
  if (Exit.isSuccess(exit)) return exit.value;
  const failure = Cause.failureOption(exit.cause);
  if (Option.isSome(failure)) throw failureForBrowser(failure.value);
  const defect = Cause.squash(exit.cause);
  if (isRedirect(defect) || isNotFound(defect)) throw defect;
  console.error(redactForLog(Cause.pretty(exit.cause)));
  throw new Error(BUG_MESSAGE);
};

export async function runEngine<A>(
  effect: Effect.Effect<A, EngineFailureTag, Engine>,
  engine: Layer.Layer<Engine> = EngineLive,
): Promise<A> {
  return valueOrThrow(await runEngineExit(effect, engine));
}
