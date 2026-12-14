import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";
import { log, openLogScope } from "#/lib/log";
import { traceIdOf } from "#/lib/request-tracing";
import type { Context } from "hono";
import type { AppDeps, AppEnv } from "#/types/variables";

const AUTH_PREFIX = "/auth/";

const AUTH_ACTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^sign-in\//, "sign-in"],
  [/^sign-out$/, "sign-out"],
  [/^get-session$/, "get-session"],
  [/^request-password-reset$/, "password-reset-request"],
  [/^reset-password(\/|$)/, "password-reset"],
  [/^change-password$/, "password-change"],
  [/^verify-email$/, "verify-email"],
  [/^send-verification-email$/, "verification-resend"],
  [/^two-factor\//, "two-factor"],
];

const authActionOf = (path: string): string | undefined => {
  if (!path.startsWith(AUTH_PREFIX)) return undefined;
  const rest = path.slice(AUTH_PREFIX.length);
  return AUTH_ACTIONS.find(([pattern]) => pattern.test(rest))?.[1] ?? "other";
};

const scanIdOf = (route: string, path: string): string | undefined => {
  const index = route.split("/").indexOf(":scanId");
  return index === -1 ? undefined : path.split("/")[index];
};

const waitUntilOf = (c: Context<AppEnv>) => (promise: Promise<unknown>) => {
  try {
    c.executionCtx.waitUntil(promise);
  } catch {
    return;
  }
};

export const requestLog = (deps: AppDeps) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const scope = openLogScope(deps.logSender(c.env), waitUntilOf(c), traceIdOf(c.req.header("traceparent")));
    const startedAt = Date.now();

    await scope.run(async () => {
      let status = 500;
      try {
        await next();
        status = c.res.status;
      } catch (cause) {
        log.error("An uncaught error left a request", { error: cause });
        throw cause;
      } finally {
        const route = routePath(c, -1);
        log.requestDone({
          method: c.req.method,
          route,
          status,
          durationMs: Date.now() - startedAt,
          action: authActionOf(c.req.path),
          accountId: scope.accountId,
          scanId: scanIdOf(route, c.req.path),
        });
        void scope.close();
      }
    });
  });
