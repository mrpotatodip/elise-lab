import { Effect } from "effect";
import { type DbError, dbErrorsAreDefects } from "#/errors";

// The one place Effects run outside the MCP and page handlers: the sign-in and a helper's line.
export const runChef = <A>(effect: Effect.Effect<A, DbError>): Promise<A> =>
  Effect.runPromise(effect.pipe(dbErrorsAreDefects, Effect.tapDefect(Effect.logError)));
