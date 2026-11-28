import type { TraceEntry } from "#/modules/scan";

const REPLAY_MS = 45_000;

type Found = { createdAt: string };

export type DemoReplayEvent<F extends Found> =
  | { kind: "trace"; atMs: number; entry: TraceEntry }
  | { kind: "finding"; atMs: number; finding: F }
  | { kind: "report"; atMs: number };

export type DemoReplayTimeline<F extends Found> = {
  events: DemoReplayEvent<F>[];
  durationMs: number;
  startMs: number;
  spanMs: number;
};

export function demoReplay<F extends Found>(
  trace: readonly TraceEntry[],
  findings: readonly F[],
): DemoReplayTimeline<F> {
  const times = [
    ...trace.flatMap((entry) => [Date.parse(entry.startedAt), Date.parse(entry.endedAt)]),
    ...findings.map((finding) => Date.parse(finding.createdAt)),
  ];
  const startMs = times.length > 0 ? Math.min(...times) : 0;
  const spanMs = times.length > 0 ? Math.max(...times) - startMs : 0;
  const atMs = (iso: string) => (spanMs === 0 ? 0 : Math.round(((Date.parse(iso) - startMs) / spanMs) * REPLAY_MS));

  const traced: DemoReplayEvent<F>[] = trace
    .toSorted((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id))
    .map(({ id, label, phase, startedAt, endedAt, count }) => ({
      kind: "trace",
      atMs: atMs(startedAt),
      entry: { id, label, phase, startedAt, endedAt, count },
    }));
  const found: DemoReplayEvent<F>[] = findings.map((finding) => ({
    kind: "finding",
    atMs: atMs(finding.createdAt),
    finding,
  }));
  const played = [...traced, ...found].toSorted((a, b) => a.atMs - b.atMs);

  return { events: [...played, { kind: "report", atMs: REPLAY_MS }], durationMs: REPLAY_MS, startMs, spanMs };
}

export function demoReplayFrame<F extends Found>(timeline: DemoReplayTimeline<F>, elapsedMs: number) {
  const elapsed = Math.min(Math.max(elapsedMs, 0), timeline.durationMs);
  const clockMs = timeline.startMs + (elapsed / timeline.durationMs) * timeline.spanMs;
  const entries: TraceEntry[] = [];
  const findings: F[] = [];
  for (const event of timeline.events) {
    if (event.atMs > elapsed) break;
    if (event.kind === "finding") findings.push(event.finding);
    if (event.kind === "trace") {
      const endedAt = new Date(Math.min(Date.parse(event.entry.endedAt), clockMs)).toISOString();
      entries.unshift({ ...event.entry, endedAt });
    }
  }
  return { entries, findings, clockMs, done: elapsed >= timeline.durationMs };
}
