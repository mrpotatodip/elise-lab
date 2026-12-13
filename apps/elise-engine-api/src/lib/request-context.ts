import { AsyncLocalStorage } from "node:async_hooks";
import type { Tracer } from "effect";

export type RequestContext = { tracer: Tracer.Tracer; rootSpan: Tracer.Span; accountIdOnSpans: boolean };

export const requestContext = new AsyncLocalStorage<RequestContext>();
