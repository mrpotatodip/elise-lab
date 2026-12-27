import { TRACE_LABEL_VALUES, type TraceLabelValue } from "@repo/contracts/elise";
import { TRACE_PHASE_COPY } from "../constants";
import type { TraceEntry } from "../schemas";

export type TracePhaseGroup = {
  key: string;
  phase: TraceEntry["phase"];
  title: string | null;
  entries: TraceEntry[];
};

export function groupTraceByPhase(entries: TraceEntry[]): TracePhaseGroup[] {
  const groups = new Map<TraceEntry["phase"], TracePhaseGroup>();
  for (const entry of entries) {
    const group = groups.get(entry.phase);
    if (group) group.entries.push(entry);
    else {
      const title = entry.phase ? TRACE_PHASE_COPY[entry.phase] : null;
      groups.set(entry.phase, { key: entry.id, phase: entry.phase, title, entries: [entry] });
    }
  }
  return [...groups.values()];
}

export type TracePhase = NonNullable<TraceEntry["phase"]>;

export function runningTracePhases(entries: TraceEntry[]): Set<TracePhase> {
  const open = new Map<TracePhase, number>();
  const ended = new Set<TracePhase>();
  const seen = new Set<TracePhase>();
  let hasMarkers = false;
  for (const { phase, label } of entries) {
    if (label === "phase_started" || label === "phase_ended") hasMarkers = true;
    if (!phase) continue;
    seen.add(phase);
    if (label === "phase_started") open.set(phase, (open.get(phase) ?? 0) + 1);
    if (label === "phase_ended") {
      open.set(phase, (open.get(phase) ?? 0) - 1);
      ended.add(phase);
    }
  }
  const running = new Set([...open].filter(([, count]) => count > 0).map(([phase]) => phase));
  if (hasMarkers) for (const phase of seen) if (!open.has(phase) && !ended.has(phase)) running.add(phase);
  return running;
}

export function summarizeTraceGroup(entries: TraceEntry[]) {
  const starts = entries.map((entry) => new Date(entry.startedAt).getTime());
  const ends = entries.map((entry) => new Date(entry.endedAt).getTime());
  return { entries: entries.length, spentMs: Math.max(...ends) - Math.min(...starts) };
}

export function traceSpan(ms: number) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

export const isTraceWork = (entry: TraceEntry) => entry.label !== "phase_started" && entry.label !== "phase_ended";

export function tallyTraceLabels(entries: TraceEntry[]) {
  const totals = new Map<TraceLabelValue, number>();
  for (const entry of entries) {
    if (isTraceWork(entry)) totals.set(entry.label, (totals.get(entry.label) ?? 0) + entry.count);
  }
  return TRACE_LABEL_VALUES.map((label) => ({ label, count: totals.get(label) ?? 0 })).filter((item) => item.count > 0);
}

export function traceAgo(iso: string, now: number) {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ${minutes % 60}m ago`;
}
