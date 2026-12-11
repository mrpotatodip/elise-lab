import { CHEF_PROTOCOL_OLDEST } from "@repo/contracts/chef";
import { Data, Effect, Option } from "effect";
import type { ChefDeps } from "#/deps";
import type { HelperRequest } from "#/modules/helper/helper-messages";

class LineError extends Data.TaggedError("LineError")<{ cause: unknown }> {}

const reach = <A>(call: () => Promise<A>) =>
  Effect.tryPromise({ try: call, catch: (cause) => new LineError({ cause }) });

const orElse =
  <A>(fallback: A) =>
  (call: Effect.Effect<A, LineError>) =>
    call.pipe(
      Effect.tapError(Effect.logWarning),
      Effect.catchTag("LineError", () => Effect.succeed(fallback)),
    );

export const tellSessionSvc = (deps: ChefDeps, sessionId: string): Effect.Effect<void> =>
  reach(() => deps.lines.changed(sessionId)).pipe(orElse<void>(undefined));

export const helperConnectedSvc = (deps: ChefDeps, helperId: string): Effect.Effect<boolean> =>
  reach(() => deps.helpers.connected(helperId)).pipe(orElse(false));

export const helperProtocolSvc = (deps: ChefDeps, helperId: string): Effect.Effect<number> =>
  reach(() => deps.helpers.protocol(helperId)).pipe(orElse(CHEF_PROTOCOL_OLDEST));

export const sendToHelperSvc = (deps: ChefDeps, helperId: string, request: HelperRequest): Effect.Effect<boolean> =>
  reach(() => deps.helpers.send(helperId, request)).pipe(orElse(false));

export const dropHelperSvc = (deps: ChefDeps, helperId: string): Effect.Effect<void> =>
  reach(() => deps.helpers.drop(helperId)).pipe(Effect.orDie);

export const untilChangedSvc = <A, E>(
  deps: ChefDeps,
  sessionId: string,
  waitMs: number,
  look: Effect.Effect<Option.Option<A>, E>,
): Effect.Effect<Option.Option<A>, E> =>
  Effect.gen(function* () {
    const deadline = Date.now() + waitMs;
    while (true) {
      const left = deadline - Date.now();
      const changed = deps.lines.next(sessionId, Math.max(left, 0)).then(
        () => null,
        (cause: unknown) => new LineError({ cause }),
      );
      const found = yield* look;
      if (Option.isSome(found) || left <= 0) return found;
      const failure = yield* Effect.promise(() => changed);
      if (failure) return yield* Effect.die(failure);
    }
  });
