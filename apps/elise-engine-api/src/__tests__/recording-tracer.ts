import { Option, Tracer } from "effect";

export type RecordedSpan = {
  name: string;
  parent: Option.Option<Tracer.AnySpan>;
  attributes: Map<string, unknown>;
  ended: boolean;
};

export const recordingTracer = () => {
  const spans: RecordedSpan[] = [];
  const tracer = Tracer.make({
    span: (name, parent, context, links, startTime, kind) => {
      const attributes = new Map<string, unknown>();
      const recorded: RecordedSpan = { name, parent, attributes, ended: false };
      spans.push(recorded);
      const span: Tracer.Span = {
        _tag: "Span",
        name,
        spanId: `span-${spans.length}`,
        traceId: Option.isSome(parent) ? parent.value.traceId : "trace-1",
        parent,
        context,
        status: { _tag: "Started", startTime },
        attributes,
        links,
        sampled: true,
        kind,
        end: () => {
          recorded.ended = true;
        },
        attribute: (key, value) => {
          attributes.set(key, value);
        },
        event: () => undefined,
        addLinks: () => undefined,
      };
      return span;
    },
    context: (f) => f(),
  });
  return { tracer, spans };
};
