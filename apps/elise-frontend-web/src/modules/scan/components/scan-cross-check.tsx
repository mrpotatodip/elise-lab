import type { CrossCheckVerdict } from "@repo/contracts/elise";
import { Badge } from "#/components/ui/badge";
import {
  SCAN_CROSS_CHECK_COPY,
  SCAN_CROSS_CHECK_LABELS,
  SCAN_CROSS_CHECK_OUT_OF_DATE,
} from "../constants/scan-cross-check-copy";
import { crossCheckRepoLabel } from "../utils/scan-cross-check-repo";

type ScanCrossCheckProps = { crossCheck: CrossCheckVerdict | null | undefined };

const SHORT_COMMIT = 7;

const inRepo = (crossCheck: CrossCheckVerdict, repoId: string) => {
  const label = crossCheckRepoLabel(crossCheck, repoId);
  return label === null ? "" : `${label} `;
};

export function ScanCrossCheck({ crossCheck }: ScanCrossCheckProps) {
  if (!crossCheck) return null;
  const copy = SCAN_CROSS_CHECK_COPY[crossCheck.verdict];
  return (
    <section aria-label={SCAN_CROSS_CHECK_LABELS.heading} className="grid content-start gap-3 rounded-md border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          {SCAN_CROSS_CHECK_LABELS.heading}
        </h3>
        <Badge variant={copy.tone}>{copy.label}</Badge>
        {crossCheck.outOfDate && (
          <Badge variant="warning">{SCAN_CROSS_CHECK_OUT_OF_DATE[crossCheck.outOfDateReason ?? "unknown"]}</Badge>
        )}
      </div>
      <p className="text-sm leading-relaxed">{copy.explain}</p>
      {crossCheck.note && <p className="whitespace-pre-wrap text-sm leading-relaxed">{crossCheck.note}</p>}
      {crossCheck.citations.length > 0 && (
        <ul className="grid gap-1 font-mono text-[13px]">
          {crossCheck.citations.map((citation) => (
            <li key={`${citation.repoId}:${citation.file}:${citation.line}`}>
              {`${inRepo(crossCheck, citation.repoId)}${citation.file}:${citation.line}`}
            </li>
          ))}
        </ul>
      )}
      {crossCheck.commits.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {SCAN_CROSS_CHECK_LABELS.read}{" "}
          {crossCheck.commits.map((read, index) => (
            <span key={`${read.repoId}:${read.branch}`}>
              {index > 0 && ", "}
              <span className="font-mono">
                {`${inRepo(crossCheck, read.repoId)}${read.branch} at ${read.commit.slice(0, SHORT_COMMIT)}`}
              </span>
            </span>
          ))}
          {SCAN_CROSS_CHECK_LABELS.hintOnly}
        </p>
      )}
    </section>
  );
}
