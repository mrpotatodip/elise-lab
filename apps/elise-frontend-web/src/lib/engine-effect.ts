import { env } from "cloudflare:workers";
import { Context, Data, Effect, Either, Layer } from "effect";
import { z } from "zod";
import { READ_TIMEOUT_MESSAGE, WRITE_TIMEOUT_MESSAGE } from "#/lib/engine-timeout";
import { redactForLog } from "#/lib/redact-log";

export class EngineTimeout extends Data.TaggedError("EngineTimeout")<{ message: string }> {}
export class EngineUnreachable extends Data.TaggedError("EngineUnreachable")<{ cause: unknown }> {}
export class EngineRefused extends Data.TaggedError("EngineRefused")<{
  message: string;
  status: number;
  code?: string;
}> {}
export class ContractBroken extends Data.TaggedError("ContractBroken")<{ message: string }> {}
export class NotSignedIn extends Data.TaggedError("NotSignedIn") {}

export type EngineCallFailure = EngineTimeout | EngineUnreachable | EngineRefused | ContractBroken;
export type EngineFailureTag = EngineCallFailure | NotSignedIn;

export type EngineAuth = { token?: string; accountId?: string };
export type EngineInit = RequestInit & { timeoutMs?: number; changesState?: boolean };

export class Engine extends Context.Tag("Engine")<
  Engine,
  {
    readonly fetch: (
      path: string,
      init: EngineInit,
      auth: EngineAuth,
    ) => Effect.Effect<Response, EngineTimeout | EngineUnreachable | EngineRefused>;
  }
>() {}

// -----
// The engine's own routes answer { data, error: { code, message } };
// Better Auth answers { code, message }.
// -----
const ErrorBodySchema = z.union([
  z.object({ error: z.object({ code: z.string(), message: z.string() }) }).transform((b) => b.error),
  z.object({ code: z.string().optional(), message: z.string() }),
]);

// -----
// What a failed schema parse carries, whichever zod copy threw it.
// -----
const ParseFailureSchema = z.object({
  issues: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() })),
});

const EXTERNAL_SERVICE_CODE = "EXTERNAL_SERVICE_ERROR";
const EXTERNAL_SERVICE_MESSAGE =
  "An outside service did not answer. Try again, and contact support if it keeps failing.";

export const ENGINE_TIMEOUT_MS = 45_000;
export const ENGINE_UPLOAD_TIMEOUT_MS = 120_000;

export const jsonPost = (body: string): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body,
});

const pathOnly = (path: string): string => path.split("?")[0] ?? path;

const fetchBuffered = async (url: string, init: RequestInit) => {
  const res = await fetch(url, init);
  return res.body ? new Response(await res.arrayBuffer(), res) : res;
};

const refusalOf = (res: Response): Effect.Effect<EngineRefused> =>
  Effect.promise(() => res.json().catch(() => null)).pipe(
    Effect.map((raw) => {
      const body = ErrorBodySchema.safeParse(raw);
      const code = body.success ? body.data.code : undefined;
      const message =
        code === EXTERNAL_SERVICE_CODE
          ? EXTERNAL_SERVICE_MESSAGE
          : body.success
            ? body.data.message
            : `Engine error ${res.status}`;
      return new EngineRefused({ message, status: res.status, code });
    }),
  );

const callEngine = (
  path: string,
  init: EngineInit,
  auth: EngineAuth,
): Effect.Effect<Response, EngineTimeout | EngineUnreachable | EngineRefused> =>
  Effect.gen(function* () {
    const { timeoutMs = ENGINE_TIMEOUT_MS, changesState, ...request } = init;
    const method = request.method ?? "GET";
    const headers = new Headers(request.headers);
    if (auth.token) headers.set("Authorization", `Bearer ${auth.token}`);
    if (auth.accountId) headers.set("x-account-id", auth.accountId);

    const limit = AbortSignal.timeout(timeoutMs);
    const signal = request.signal ? AbortSignal.any([request.signal, limit]) : limit;
    const write = changesState ?? method !== "GET";
    const res = yield* Effect.tryPromise({
      try: () => fetchBuffered(`${env.ELISE_ENGINE_URL}${path}`, { ...request, headers, signal }),
      catch: (cause) =>
        limit.aborted && signal.reason === limit.reason
          ? new EngineTimeout({ message: write ? WRITE_TIMEOUT_MESSAGE : READ_TIMEOUT_MESSAGE })
          : new EngineUnreachable({ cause }),
    }).pipe(
      Effect.tapErrorTag("EngineTimeout", () =>
        Effect.sync(() =>
          console.error(`engine: ${method} ${pathOnly(path)} did not answer within ${timeoutMs / 1000} s`),
        ),
      ),
      Effect.tapErrorTag("EngineUnreachable", (unreachable) =>
        Effect.sync(() =>
          console.error(redactForLog(`engine: ${method} ${pathOnly(path)} unreachable: ${String(unreachable.cause)}`)),
        ),
      ),
    );
    if (res.ok) return res;
    console.error(`engine: ${method} ${pathOnly(path)} answered ${res.status}`);
    const refused = yield* refusalOf(res);
    return yield* refused;
  });

export const EngineLive = Layer.succeed(Engine, { fetch: callEngine });

export const engineFetchEffect = (
  path: string,
  init: EngineInit = {},
  auth: EngineAuth = {},
): Effect.Effect<Response, EngineTimeout | EngineUnreachable | EngineRefused, Engine> =>
  Effect.flatMap(Engine, (engine) => engine.fetch(path, init, auth));

// -----
// Structural, not z.ZodType: @repo/contracts may resolve a different zod
// copy than this app, and their types do not mix.
// -----
export type Parser<T> = Pick<z.ZodType<T>, "parse">;

const brokenBody = (path: string, detail: string) =>
  new ContractBroken({
    message: `The engine sent an unexpected response for ${pathOnly(path)}: ${detail}. The engine may be older than this dashboard.`,
  });

export const engineJsonEffect = <T>(
  schema: Parser<T>,
  path: string,
  init: EngineInit = {},
  auth: EngineAuth = {},
): Effect.Effect<T, EngineCallFailure, Engine> =>
  Effect.gen(function* () {
    const res = yield* engineFetchEffect(path, init, auth);
    const raw = yield* Effect.tryPromise({
      try: () => res.json(),
      catch: () => brokenBody(path, "body is not JSON"),
    });
    const envelope = z.object({ data: z.unknown() }).safeParse(raw);
    if (!envelope.success) return yield* brokenBody(path, "body has no data");
    const parsed = yield* Effect.try({ try: () => schema.parse(envelope.data.data), catch: (error) => error }).pipe(
      Effect.either,
    );
    if (Either.isRight(parsed)) return parsed.right;
    const broken = ParseFailureSchema.safeParse(parsed.left);
    const [first] = broken.success ? broken.data.issues : [];
    if (!broken.success || !first) return yield* Effect.die(parsed.left);
    const more = broken.data.issues.length > 1 ? ` (and ${broken.data.issues.length - 1} more)` : "";
    console.error(`engine: ${pathOnly(path)} broke the contract`, JSON.stringify(broken.data.issues));
    return yield* brokenBody(path, `${first.path.join(".") || "body"} ${first.message}${more}`);
  });

export const engineBodyEffect = <T>(schema: Parser<T>, res: Response, path: string): Effect.Effect<T, ContractBroken> =>
  Effect.gen(function* () {
    const raw = yield* Effect.tryPromise({
      try: () => res.json(),
      catch: () => brokenBody(path, "body is not JSON"),
    });
    return yield* Effect.try({
      try: () => schema.parse(raw),
      catch: () => brokenBody(path, "body has an unexpected shape"),
    });
  });

export const withRefusalMessage =
  (messageFor: (refused: EngineRefused) => string | undefined) =>
  <A, R>(effect: Effect.Effect<A, EngineFailureTag, R>): Effect.Effect<A, EngineFailureTag, R> =>
    Effect.catchTag(effect, "EngineRefused", (refused) => {
      const message = messageFor(refused);
      return Effect.fail(
        message === undefined ? refused : new EngineRefused({ message, status: refused.status, code: refused.code }),
      );
    });
