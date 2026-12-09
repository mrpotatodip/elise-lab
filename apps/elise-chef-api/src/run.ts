import { Effect } from "effect";
import { type DbError, dbErrorsAreDefects } from "#/errors";

export const runChef = <A>(effect: Effect.Effect<A, DbError>): Promise<A> =>
  Effect.runPromise(effect.pipe(dbErrorsAreDefects, Effect.tapDefect(Effect.logError)));
