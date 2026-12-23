import type { ChangedLines } from "#/modules/source-app/schemas";
import type { PathPoint, ScannedFinding } from "#/modules/source-app/types";

const normal = (path: string) => path.replace(/^\.\//, "");

const NOT_REPO_RELATIVE = /^([\\/]|[A-Za-z]:)|\\/;

const cannotBeMatched = (points: PathPoint[]) =>
  points.some(({ file }) => NOT_REPO_RELATIVE.test(file) || normal(file).split("/").includes(".."));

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
  const points = pointsOf(finding);
  if (points.length === 0) {
    const { file } = finding;
    return file !== null && diff.files.some((change) => normal(change.path) === normal(file));
  }
  if (cannotBeMatched(points)) return true;
  const spans = spansOf(points);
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
