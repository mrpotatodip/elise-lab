import { Context, Exit, Option, Tracer } from "effect";
import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";
import { currentLogScope, log } from "#/lib/log";
import { requestContext } from "#/lib/request-context";
import type { Context as HonoContext } from "hono";
import type { AppDeps, AppEnv, Telemetry } from "#/types/variables";

const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

const parseTraceparent = (header: string | undefined) => {
  const match = header ? TRACEPARENT.exec(header.trim().toLowerCase()) : null;
  if (!match || /^0+$/.test(match[1]!) || /^0+$/.test(match[2]!)) return null;
  return Tracer.externalSpan({
    traceId: match[1]!,
    spanId: match[2]!,
    sampled: (Number.parseInt(match[3]!, 16) & 1) === 1,
  });
};

export const traceIdOf = (header: string | undefined): string | undefined => parseTraceparent(header)?.traceId;

const nowNanos = () => BigInt(Date.now()) * 1_000_000n;

const bufferingTracer = (base: Tracer.Tracer, buffer: Tracer.Span[]): Tracer.Tracer =>
  Tracer.make({
    span: (options) => {
      const span = base.span(options);
      buffer.push(span);
      return span;
    },
    context: base.context,
  });

type EnabledTelemetry = Extract<Telemetry, { enabled: true }>;

const flushSpans = async (
  exportSpans: EnabledTelemetry["exportSpans"],
  buffer: ReadonlyArray<Tracer.Span>,
): Promise<void> => {
  try {
    await exportSpans(buffer);
  } catch (cause) {
    log.error("telemetry export failed", { cause });
  }
};

const openRootSpan = (c: HonoContext<AppEnv>, telemetry: EnabledTelemetry) => {
  try {
    const incoming = parseTraceparent(c.req.header("traceparent"));
    const sampled = incoming ? incoming.sampled : Math.random() < telemetry.sampleRate;
    if (!sampled) return null;
    const buffer: Tracer.Span[] = [];
    const tracer = bufferingTracer(telemetry.tracer, buffer);
    const rootSpan = tracer.span({
      name: `${c.req.method} ${routePath(c, -1)}`,
      parent: incoming ? Option.some(incoming) : Option.none(),
      annotations: Context.empty(),
      links: [],
      startTime: nowNanos(),
      kind: "server",
      root: false,
      sampled: true,
    });
    rootSpan.attribute("http.request.method", c.req.method);
    return { tracer, rootSpan, buffer };
  } catch (cause) {
    log.error("telemetry span failed", { cause });
    return null;
  }
};

const closeRootSpan = (
  c: HonoContext<AppEnv>,
  telemetry: EnabledTelemetry,
  root: NonNullable<ReturnType<typeof openRootSpan>>,
) => {
  try {
    root.rootSpan.attribute("http.response.status_code", c.res.status);
    root.rootSpan.end(nowNanos(), Exit.void);
    c.executionCtx.waitUntil(flushSpans(telemetry.exportSpans, root.buffer));
  } catch (cause) {
    log.error("telemetry flush failed", { cause });
  }
};

export const requestTracing = (deps: AppDeps) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const { telemetry } = deps;
    if (!telemetry.enabled) return next();
    const root = openRootSpan(c, telemetry);
    if (!root) return next();

    try {
      await requestContext.run(
        { tracer: root.tracer, rootSpan: root.rootSpan, accountIdOnSpans: telemetry.accountIdOnSpans ?? true },
        next,
      );
    } finally {
      closeRootSpan(c, telemetry, root);
    }
  });

export const annotateAccount = (accountId: string): void => {
  const logScope = currentLogScope();
  if (logScope) logScope.accountId = accountId;
  const context = requestContext.getStore();
  if (context?.accountIdOnSpans) context.rootSpan.attribute("elise.account.id", accountId);
};
