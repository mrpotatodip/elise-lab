import { z } from "zod";
import {
  RUNNER_JOB_PHASE_VALUES,
  type RunnerPhaseAgentRuns,
  type ScanPhaseUsage,
  type ScanUsage,
} from "@repo/contracts/elise";
import { SCAN_PHASES_COST_TOLERANCE_USD } from "#/modules/scan-phases/constants";

// -----
// The sum of the numbers that are there, or null when none is: a run
// that reported no turns has no turns, not zero.
// -----
export const sumOrNull = (values: (number | null)[]): number | null =>
  values.some((value) => value !== null) ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;

const Count = z.number().int().min(0).catch(0);

// -----
// The final `result` line of `claude --print --output-format
// stream-json --verbose`, which has the fields of the old single
// JSON result.
// Every field is optional: a missing one counts as zero.
// -----
const AgentResultSchema = z.object({
  type: z.string().optional(),
  total_cost_usd: z.number().min(0).optional(),
  num_turns: z.number().int().min(0).optional(),
  duration_ms: z.number().int().min(0).optional(),
  usage: z
    .object({
      input_tokens: Count.optional(),
      output_tokens: Count.optional(),
      cache_read_input_tokens: Count.optional(),
      cache_creation_input_tokens: Count.optional(),
    })
    .optional(),
});

const usageOf = ({ usage, total_cost_usd, num_turns, duration_ms }: z.infer<typeof AgentResultSchema>): ScanUsage => ({
  inputTokens: usage?.input_tokens ?? 0,
  outputTokens: usage?.output_tokens ?? 0,
  cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
  cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
  costUsd: total_cost_usd ?? 0,
  turns: num_turns ?? null,
  durationMs: duration_ms ?? null,
});

const parseResult = (text: string) => {
  try {
    return AgentResultSchema.safeParse(JSON.parse(text));
  } catch {
    return null;
  }
};

// -----
// The log is one JSON object per line, the report last. A stray
// line is skipped: the last line that starts with "{" wins.
// -----
export const parseAgentUsage = (log: string): ScanUsage | null => {
  const lastObjectLine = log
    .trim()
    .split("\n")
    .findLast((line) => line.startsWith("{"));
  const parsed = parseResult(log.trim()) ?? (lastObjectLine ? parseResult(lastObjectLine) : null);
  if (!parsed?.success || (parsed.data.usage === undefined && parsed.data.total_cost_usd === undefined)) return null;
  return usageOf(parsed.data);
};

const addUsage = (a: ScanUsage, b: ScanUsage): ScanUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  costUsd: a.costUsd + b.costUsd,
  turns: sumOrNull([a.turns, b.turns]),
  durationMs: sumOrNull([a.durationMs, b.durationMs]),
});

export const usageOfAgentRuns = (reported: RunnerPhaseAgentRuns[]): ScanUsage | null => {
  const phases = RUNNER_JOB_PHASE_VALUES.flatMap((phase) => {
    const runs = reported.filter((entry) => entry.phase === phase).flatMap((entry) => entry.agentRuns);
    return runs.length === 0 ? [] : [{ ...runs.reduce(addUsage), phase }];
  });
  if (phases.length === 0) return null;
  const { phase: _, ...total } = phases.reduce((sum, own) => ({ ...addUsage(sum, own), phase: own.phase }));
  return { ...total, phases };
};

export const parseAgentPhases = (log: string): ScanPhaseUsage[] | null => {
  const results = log
    .trim()
    .split("\n")
    .flatMap((line) => {
      const parsed = line.startsWith("{") ? parseResult(line) : null;
      return parsed?.success && parsed.data.type === "result" ? [usageOf(parsed.data)] : [];
    });
  const total = results.at(-1);
  const runs = results.slice(0, -1);
  if (total === undefined || runs.length === 0) return null;
  const phases = RUNNER_JOB_PHASE_VALUES.flatMap((phase, index) => {
    const own = index === RUNNER_JOB_PHASE_VALUES.length - 1 ? runs.slice(index) : runs.slice(index, index + 1);
    return own.length === 0 ? [] : [{ ...own.reduce(addUsage), phase }];
  });
  const spent = phases.reduce((sum, phase) => sum + phase.costUsd, 0);
  return Math.abs(spent - total.costUsd) <= SCAN_PHASES_COST_TOLERANCE_USD ? phases : null;
};
