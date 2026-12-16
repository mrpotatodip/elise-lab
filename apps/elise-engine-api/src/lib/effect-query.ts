import { Cause, Data, Effect, Exit, Option } from "effect";
import {
  type AppError,
  ConflictError,
  ExternalServiceError,
  ForbiddenError,
  InternalServiceError,
  NotFoundError,
  TooManyRequestsError,
  UnreadableError,
  ValidationError,
} from "#/lib/errors";
import { log } from "#/lib/log";
import { requestContext } from "#/lib/request-context";

export class DbError extends Data.TaggedError("DbError")<{
  cause: unknown;
}> {}
export class ExternalError extends Data.TaggedError("ExternalError")<{
  cause: unknown;
}> {}
export class ParseError extends Data.TaggedError("ParseError")<{
  cause: unknown;
}> {}

export class NotFound extends Data.TaggedError("NotFound")<{
  message: string;
}> {}
export class Conflict extends Data.TaggedError("Conflict")<{
  message: string;
  code?: string;
}> {}
export class Forbidden extends Data.TaggedError("Forbidden")<{
  message: string;
  code?: string;
}> {}
export class Invalid extends Data.TaggedError("Invalid")<{
  message: string;
  code?: string;
}> {}
export class Unreadable extends Data.TaggedError("Unreadable")<{
  message: string;
}> {}
export class RateLimited extends Data.TaggedError("RateLimited")<{
  code: string;
  message: string;
}> {}

export type DomainFailure = NotFound | Conflict | Forbidden | Invalid | Unreadable | RateLimited;
export type AppFailure = DomainFailure | DbError | ExternalError | ParseError;

export const toDbError = (cause: unknown): DbError => new DbError({ cause });
export const toExternalError = (cause: unknown): ExternalError => new ExternalError({ cause });
export const toParseError = (cause: unknown): ParseError => new ParseError({ cause });

export function toAppError(failure: AppFailure): AppError {
  switch (failure._tag) {
    case "NotFound":
      return new NotFoundError(failure.message);
    case "Conflict":
      return new ConflictError(failure.message, failure.code);
    case "Forbidden":
      return new ForbiddenError(failure.message, failure.code);
    case "Invalid":
      return new ValidationError(failure.message, failure.code);
    case "Unreadable":
      return new UnreadableError(failure.message);
    case "RateLimited":
      return new TooManyRequestsError(failure.message, failure.code);
    case "DbError":
      return new InternalServiceError("Database error", { cause: failure });
    case "ExternalError":
      return new ExternalServiceError("External service failed", { cause: failure });
    case "ParseError":
      return new ExternalServiceError("Unreadable upstream response", { cause: failure });
  }
}

export const runEffectExit = <A, E>(effect: Effect.Effect<A, E>): Promise<Exit.Exit<A, E>> => {
  const context = requestContext.getStore();
  return Effect.runPromiseExit(
    context ? effect.pipe(Effect.withTracer(context.tracer), Effect.withParentSpan(context.rootSpan)) : effect,
  );
};

export async function runEffect<A>(effect: Effect.Effect<A, AppFailure>): Promise<A> {
  const exit = await runEffectExit(effect);
  if (Exit.isSuccess(exit)) return exit.value;
  const failure = Cause.findErrorOption(exit.cause);
  if (Option.isSome(failure)) throw toAppError(failure.value);
  log.error("Unexpected failure in an effect", { cause: Cause.pretty(exit.cause) });
  throw new InternalServiceError("Unexpected failure", { cause: Cause.squash(exit.cause) });
}

class RolledBack extends Data.TaggedError("RolledBack") {}

export const effectInCallback = <D, A, E>(
  open: (callback: (db: D) => Promise<Exit.Exit<A, E>>) => Promise<Exit.Exit<A, E>>,
  run: (db: D) => Effect.Effect<A, E>,
): Effect.Effect<A, E | DbError> =>
  Effect.suspend(() => {
    let failed: Exit.Exit<A, E> | undefined;
    return Effect.tryPromise({
      try: () =>
        open(async (db) => {
          const exit = await Effect.runPromiseExit(run(db));
          if (Exit.isFailure(exit)) {
            failed = exit;
            throw new RolledBack();
          }
          return exit;
        }),
      catch: (cause): Exit.Exit<A, E | DbError> => failed ?? Exit.fail(toDbError(cause)),
    }).pipe(
      Effect.match({ onSuccess: (exit) => exit, onFailure: (exit) => exit }),
      Effect.flatMap((exit) => exit),
    );
  });
