import type { CrossCheckVerdict } from "@repo/contracts/elise";
import { Badge } from "#/components/ui/badge";
import { SCAN_CROSS_CHECK_COPY } from "../constants/scan-cross-check-copy";

type ScanCrossCheckProps = { crossCheck: CrossCheckVerdict | null | undefined };

const SHORT_COMMIT = 7;

export function ScanCrossCheck({ crossCheck }: ScanCrossCheckProps) {
  if (!crossCheck) return null;
  const copy = SCAN_CROSS_CHECK_COPY[crossCheck.verdict];
  return (
    <section aria-label="Cross-check" className="grid content-start gap-3 rounded-md border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Cross-check</h3>
        <Badge variant={copy.tone}>{copy.label}</Badge>
        {crossCheck.outOfDate && (
          <Badge variant="warning">Out of date: a newer scan exists on one of these branches</Badge>
        )}
      </div>
      <p className="text-sm leading-relaxed">{copy.explain}</p>
      {crossCheck.note && <p className="whitespace-pre-wrap text-sm leading-relaxed">{crossCheck.note}</p>}
      {crossCheck.citations.length > 0 && (
        <ul className="grid gap-1 font-mono text-[13px]">
          {crossCheck.citations.map((citation) => (
            <li key={`${citation.repoId}:${citation.file}:${citation.line}`}>
              {citation.file}:{citation.line}
            </li>
          ))}
        </ul>
      )}
      {crossCheck.commits.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Read{" "}
          {crossCheck.commits.map((read, index) => (
            <span key={`${read.repoId}:${read.branch}`}>
              {index > 0 && ", "}
              <span className="font-mono">
                {read.branch} at {read.commit.slice(0, SHORT_COMMIT)}
              </span>
            </span>
          ))}
          . A hint only: it does not change this finding's status.
        </p>
      )}
    </section>
  );
}
