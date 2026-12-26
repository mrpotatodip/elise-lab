import { describe, expect, it } from "vitest";
import type { TraceEntry } from "#/modules/scan/schemas";
import { groupTraceByPhase, runningTracePhases, tallyTraceLabels } from "#/modules/scan/utils/scan-trace";

const at = "2026-11-19T03:00:00.000Z";

function entry(id: string, label: TraceEntry["label"], phase: TraceEntry["phase"], count = 1): TraceEntry {
  return { id, label, phase, startedAt: at, endedAt: at, count };
}

describe("tallyTraceLabels", () => {
  it("counts a merged entry as its repeats and leaves out the Phase markers", () => {
    const entries = [
      entry("a", "phase_started", "hunt"),
      entry("b", "reading_files", "hunt", 5),
      entry("c", "reasoning", "hunt"),
      entry("d", "reading_files", "hunt", 2),
      entry("e", "phase_ended", "hunt"),
    ];
    expect(tallyTraceLabels(entries)).toEqual([
      { label: "reasoning", count: 1 },
      { label: "reading_files", count: 7 },
    ]);
  });
});

describe("groupTraceByPhase", () => {
  it("starts a new group when the Phase changes, newest first", () => {
    const groups = groupTraceByPhase([
      entry("a", "reasoning", "hunt"),
      entry("b", "writing", "hunt"),
      entry("c", "reasoning", "recon"),
    ]);
    expect(groups.map((group) => [group.title, group.entries.length])).toEqual([
      ["Hunt", 2],
      ["Recon", 1],
    ]);
  });

  it("keeps one group for each Phase when entries of two Phases take turns", () => {
    const groups = groupTraceByPhase([
      entry("a", "reasoning", "check"),
      entry("b", "writing", "hunt"),
      entry("c", "reasoning", "check"),
      entry("d", "writing", "hunt"),
    ]);
    expect(groups.map((group) => [group.title, group.entries.map((e) => e.id)])).toEqual([
      ["Check", ["a", "c"]],
      ["Hunt", ["b", "d"]],
    ]);
  });
});

describe("runningTracePhases", () => {
  it("names every Phase that has started and not ended", () => {
    const entries = [
      entry("a", "reasoning", "check"),
      entry("b", "phase_started", "check"),
      entry("c", "phase_ended", "recon"),
      entry("d", "phase_started", "hunt"),
      entry("e", "phase_started", "recon"),
    ];
    expect([...runningTracePhases(entries)].toSorted()).toEqual(["check", "hunt"]);
  });

  it("counts two runs of one Phase that started and one that ended as still running", () => {
    const entries = [
      entry("a", "phase_ended", "hunt"),
      entry("b", "phase_started", "hunt"),
      entry("c", "phase_started", "hunt"),
    ];
    expect([...runningTracePhases(entries)]).toEqual(["hunt"]);
  });

  it("names a Phase that has entries before its start marker, as the First look and early checks write them", () => {
    const entries = [
      entry("a", "phase_started", "recon"),
      entry("b", "reasoning", "hunt"),
      entry("c", "reasoning", "check"),
      entry("d", "phase_ended", "recon"),
    ];
    expect([...runningTracePhases(entries)].toSorted()).toEqual(["check", "hunt"]);
  });

  it("does not name a Phase that has ended again because it also had entries before its marker", () => {
    const entries = [
      entry("a", "reasoning", "hunt"),
      entry("b", "phase_started", "hunt"),
      entry("c", "reasoning", "hunt"),
      entry("d", "phase_ended", "hunt"),
    ];
    expect(runningTracePhases(entries).size).toBe(0);
  });

  it("names none for a Scan from an older Runner that left out the markers", () => {
    expect(runningTracePhases([entry("a", "reasoning", "hunt")]).size).toBe(0);
  });
});
