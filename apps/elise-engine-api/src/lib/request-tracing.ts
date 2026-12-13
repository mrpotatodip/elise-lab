import { Context, Exit, Option, Tracer } from "effect";
import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";
import { requestContext } from "#/lib/request-context";
import type { AppDeps, AppEnv } from "#/types/variables";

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

const nowNanos = () => BigInt(Date.now()) * 1_000_000n;

export const noopTracer: Tracer.Tracer = Tracer.make({
  span: (name, parent, context, links, startTime, kind) => ({
    _tag: "Span",
    name,
    spanId: "0000000000000000",
    traceId: "00000000000000000000000000000000",
    parent,
    context,
    status: { _tag: "Started", startTime },
    attributes: new Map(),
    links,
    sampled: false,
    kind,
    end: () => undefined,
    attribute: () => undefined,
    event: () => undefined,
    addLinks: () => undefined,
  }),
  context: (f) => f(),
});

const bufferingTracer = (base: Tracer.Tracer, buffer: Tracer.Span[]): Tracer.Tracer =>
  Tracer.make({
    span: (...args) => {
      const span = base.span(...args);
      buffer.push(span);
      return span;
    },
    context: (f, fiber) => base.context(f, fiber),
  });

export const requestTracing = (deps: AppDeps) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const incoming = parseTraceparent(c.req.header("traceparent"));
    const sampled = incoming ? incoming.sampled : Math.random() < deps.traceSampleRate;
    const buffer: Tracer.Span[] = [];
    const tracer = sampled && deps.tracer !== noopTracer ? bufferingTracer(deps.tracer, buffer) : noopTracer;
    const method = c.req.method;
    const rootSpan = tracer.span(
      `${method} ${routePath(c, -1)}`,
      incoming ? Option.some(incoming) : Option.none(),
      Context.empty(),
      [],
      nowNanos(),
      "server",
    );
    rootSpan.attribute("http.request.method", method);

    await requestContext.run({ tracer, rootSpan, accountIdOnSpans: deps.accountIdOnSpans }, next);

    rootSpan.attribute("http.response.status_code", c.res.status);
    rootSpan.end(nowNanos(), Exit.void);
    if (buffer.length > 0) c.executionCtx.waitUntil(flushSpans(deps, buffer));
  });

const flushSpans = (deps: AppDeps, buffer: ReadonlyArray<Tracer.Span>): Promise<void> =>
  Promise.resolve()
    .then(() => deps.exportSpans(buffer))
    .catch((cause: unknown) => {
      console.error(`telemetry export failed: ${cause instanceof Error ? cause.name : "unknown"}`);
    });

export const annotateAccount = (accountId: string): void => {
  const context = requestContext.getStore();
  if (context?.accountIdOnSpans) context.rootSpan.attribute("elise.account.id", accountId);
};
