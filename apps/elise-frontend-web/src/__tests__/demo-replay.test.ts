import { describe, expect, it } from "vitest";
import { demoReplay } from "#/modules/demo/utils/demo-replay";
import type { TraceEntry } from "#/modules/scan/schemas";

const at = (minutes: number) => new Date(Date.UTC(2026, 10, 1, 10, minutes)).toISOString();

const entry = (id: string, label: TraceEntry["label"], phase: TraceEntry["phase"], from: number, to = from) => ({
  id,
  label,
  phase,
  startedAt: at(from),
  endedAt: at(to),
  count: 1,
});

const trace = [
  entry("c", "writing", "report", 17, 20),
  entry("a", "reading_files", "recon", 0, 3),
  entry("b", "reasoning", "hunt", 3, 12),
];
const findings = [{ createdAt: at(14), title: "IDOR" }];

describe("demoReplay", () => {
  it("plays the Trace and the Live findings in the order they happened, and ends on the Report", () => {
    const { events } = demoReplay(trace, findings);
    expect(
      events.map((event) =>
        event.kind === "trace" ? event.entry.label : event.kind === "finding" ? event.finding.title : "report",
      ),
    ).toEqual(["reading_files", "reasoning", "IDOR", "writing", "report"]);
  });

  it.each([
    ["a twenty minute Scan", trace],
    ["a three hour Scan", [entry("a", "reasoning", "recon", 0, 180)]],
    ["a Trace of one instant", [entry("a", "phase_started", "recon", 0)]],
  ])("lasts between 30 and 60 seconds for %s", (_name, entries) => {
    const { events, durationMs } = demoReplay(entries, []);
    expect(durationMs).toBeGreaterThanOrEqual(30_000);
    expect(durationMs).toBeLessThanOrEqual(60_000);
    expect(events.map((event) => event.atMs >= 0 && event.atMs <= durationMs)).not.toContain(false);
  });

  it("carries the labels of a Trace entry and nothing else", () => {
    const leaky = { ...entry("a", "reading_files", "recon", 0), path: "src/secret.ts" };
    const [first] = demoReplay([leaky], []).events;
    expect(first).toEqual({ kind: "trace", atMs: 0, entry: entry("a", "reading_files", "recon", 0) });
  });
});
