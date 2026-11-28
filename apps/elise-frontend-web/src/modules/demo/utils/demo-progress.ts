import { TRACE_PHASE_COPY, type TraceEntry } from "#/modules/scan";

export function demoProgress(entries: readonly TraceEntry[], found: number, done: boolean) {
  const findings = `${found} ${found === 1 ? "finding" : "findings"}`;
  if (done) return `Replay finished with ${findings}. The Report is below.`;
  const phase = entries.find((entry) => entry.phase !== null)?.phase;
  if (!phase) return "Replay starting.";
  const phases = Object.keys(TRACE_PHASE_COPY);
  return `Phase ${phases.indexOf(phase) + 1} of ${phases.length}, ${TRACE_PHASE_COPY[phase]}. ${findings} so far.`;
}
