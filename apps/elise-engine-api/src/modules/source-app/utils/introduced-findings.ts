import { z } from "zod";
import type { FindingSeverityValue, FindingStatusValue } from "@repo/contracts/elise";

const SpanSchema = z.tuple([z.number().int(), z.number().int()]);

export const ChangedLinesSchema = z.object({
  base: z.string(),
  head: z.string(),
  files: z.array(
    z.object({
      path: z.string(),
      oldPath: z.string().optional(),
      added: z.array(SpanSchema),
      changed: z.array(SpanSchema),
      removed: z.array(z.object({ from: z.number().int(), to: z.number().int(), after: z.number().int() })),
    }),
  ),
});

export type ChangedLines = z.infer<typeof ChangedLinesSchema>;

export type PathPoint = { file: string; line: number };

export type ScannedFinding = {
  findingId: string;
  status: FindingStatusValue;
  severity: FindingSeverityValue | null;
  estimatedSeverity: FindingSeverityValue | null;
  title: string;
  file: string | null;
  line: number | null;
  path: PathPoint[];
};

const normal = (path: string) => path.replace(/^\.\//, "");

const pointsOf = (finding: ScannedFinding): PathPoint[] => {
  if (finding.path.length > 0) return finding.path;
  return finding.file !== null && finding.line !== null ? [{ file: finding.file, line: finding.line }] : [];
};

const spansOf = (points: PathPoint[]) => {
  const spans = new Map<string, { min: number; max: number }>();
  for (const { file, line } of points) {
    const key = normal(file);
    const span = spans.get(key);
    spans.set(key, span ? { min: Math.min(span.min, line), max: Math.max(span.max, line) } : { min: line, max: line });
  }
  return spans;
};

const touches = (diff: ChangedLines, finding: ScannedFinding): boolean => {
  const spans = spansOf(pointsOf(finding));
  return diff.files.some((change) => {
    const span = spans.get(normal(change.path));
    if (span === undefined) return false;
    const overlaps = ([from, to]: readonly [number, number]) => from <= span.max && to >= span.min;
    return (
      change.added.some(overlaps) ||
      change.changed.some(overlaps) ||
      change.removed.some(({ after }) => after >= span.min - 1 && after <= span.max)
    );
  });
};

export const introducedFindingsOf = (diff: ChangedLines, findings: readonly ScannedFinding[]): ScannedFinding[] =>
  findings.filter((finding) => touches(diff, finding));
