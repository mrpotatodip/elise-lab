import { Data, Effect } from "effect";

export class DbError extends Data.TaggedError("DbError")<{ cause: unknown }> {}
export class NotFound extends Data.TaggedError("NotFound")<{ message: string }> {}
export class Conflict extends Data.TaggedError("Conflict")<{ message: string }> {}
export class Invalid extends Data.TaggedError("Invalid")<{ message: string }> {}

export const toDbError = (cause: unknown) => new DbError({ cause });

export const takenAtOnce = (cause: unknown) =>
  pgCode(cause) === "23505"
    ? new Conflict({ message: "Something else wrote the same entry at the same time. Call again." })
    : toDbError(cause);

export type ChefFailure = NotFound | Conflict | Invalid;

export const dbErrorsAreDefects = <A>(effect: Effect.Effect<A, ChefFailure | DbError>): Effect.Effect<A, ChefFailure> =>
  effect.pipe(Effect.catchTag("DbError", (error) => Effect.die(error.cause)));

export const pgCode = (cause: unknown): string | undefined => {
  for (let at = cause; at instanceof Object; at = "cause" in at ? at.cause : undefined) {
    if ("code" in at && typeof at.code === "string") return at.code;
  }
  return undefined;
};
