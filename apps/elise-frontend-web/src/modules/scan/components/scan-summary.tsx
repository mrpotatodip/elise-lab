import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "#/components/ui/card";
import { useHydrated } from "#/lib/use-hydrated";
import { retryRead } from "#/lib/engine-timeout";
import { scanDiffQuery } from "../hooks";
import { SEVERITIES, type ScanStatus } from "../schemas";
import {
  hasScanComparison,
  scanCost,
  scanDiffView,
  scanDuration,
  scanNothingReportedText,
  scanPlural,
  scanTokens,
  scanUnfinishedNote,
} from "../utils";
import { ScanSeverityDots } from "./scan-severity-dots";

type ColumnProps = { label: string; children: ReactNode };

function Column({ label, children }: ColumnProps) {
  return (
    <section aria-label={label} className="grid grid-cols-1 content-start gap-4 p-6">
      <h2 className="text-sm font-medium text-muted-foreground">{label}</h2>
      {children}
    </section>
  );
}

function Line({ label, value }: { label: string; value: ReactNode }) {
  return (
    <li className="flex items-baseline justify-between gap-4">
      <span>{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </li>
  );
}

// -----
// The same card as Team and Plan: three columns, each with one lead number and
// a few plain lines. The cost column is there only when usage was recorded.
// -----
export function ScanSummary({ scan }: { scan: ScanStatus }) {
  const { summary, usage, commitTotals } = scan;
  const comparable = hasScanComparison(scan);
  const { data: loadedDiff } = useQuery({ ...scanDiffQuery(scan.scanId), enabled: comparable, retry: retryRead });
  const diff = useHydrated() ? loadedDiff : undefined;
  if (!summary && !usage) return null;

  const full = scan.skill === "full";
  const added = full ? diff?.new.length : summary?.new;
  const seenAgain = full ? diff?.stillOpen.length : summary?.carried;
  const view = diff && scanDiffView(diff, full);

  const hasSeverity = summary ? SEVERITIES.some((s) => summary.severity[s] > 0) : false;
  const notRated = summary ? summary.total - SEVERITIES.reduce((sum, s) => sum + summary.severity[s], 0) : 0;
  const duration = scanDuration(usage?.durationMs);
  const tokens = usage ? usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens : 0;

  return (
    <section aria-label="Scan summary">
      <Card className="grid overflow-hidden lg:grid-cols-3 lg:divide-x">
        {summary && (
          <Column label="What it found">
            <p className="text-[40px] font-semibold leading-none tracking-tight tabular-nums">
              {commitTotals?.findings ?? summary.total}
              <span className="ml-1.5 text-sm font-normal tracking-normal text-muted-foreground">
                {(commitTotals?.findings ?? summary.total) === 1 ? "finding" : "findings"}
              </span>
            </p>
            {commitTotals && (
              <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
                In all {commitTotals.scans} Scans of this commit. {scanUnfinishedNote(commitTotals.unfinished)}{" "}
                <span className="font-semibold text-foreground tabular-nums">{summary.total}</span> from this scan.
              </p>
            )}
            {(hasSeverity || notRated > 0) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <ScanSeverityDots counts={summary.severity} />
                {notRated > 0 && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <span aria-hidden="true" className="size-1.5 rounded-full border border-muted-foreground" />
                    <span className="tabular-nums">{notRated}</span> not rated
                  </span>
                )}
              </div>
            )}
            <ul className="grid gap-3 text-sm leading-relaxed">
              <Line label="Confirmed by the scan" value={summary.total - summary.needsValidation} />
              <Line label="Needs a person to check by hand" value={summary.needsValidation} />
            </ul>
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
              {summary.total === 0
                ? scanNothingReportedText(scan.profileMet)
                : summary.needsValidation > 0
                  ? `${scanPlural(summary.needsValidation, "finding is", "findings are")} likely but unverified. Check by hand before acting.`
                  : scan.fixCheckOf
                    ? "Each finding this Scan reported is confirmed. The old problems have their own list below."
                    : "Every finding was verified."}
            </p>
          </Column>
        )}

        {summary && (
          <Column label={scan.fixCheckOf ? "Compared with the first Scan" : "Compared with earlier scans"}>
            {comparable && (diff === undefined || diff.previousScanId !== null) ? (
              <>
                <p className="text-[40px] font-semibold leading-none tracking-tight tabular-nums">
                  {diff === undefined ? "-" : added}
                  <span className="ml-1.5 text-sm font-normal tracking-normal text-muted-foreground">
                    {view?.added}
                  </span>
                </p>
                <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
                  {diff === undefined
                    ? scan.fixCheckOf
                      ? "Comparing with the first Scan…"
                      : "Comparing with the last scan…"
                    : scan.fixCheckOf
                      ? `Already known from that branch: ${seenAgain}.`
                      : `${seenAgain} carried over from earlier scans and seen again. The rest of this page shows ${diff.sameCommit ? "where the scans differ" : "what changed"}.`}
                </p>
              </>
            ) : (
              <>
                <p className="text-[40px] font-semibold leading-none tracking-tight">None</p>
                <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
                  {scan.branchId
                    ? "There is no earlier scan to compare with yet."
                    : "A one-off scan has no history to compare with."}
                </p>
              </>
            )}
          </Column>
        )}

        {usage && (
          <Column label={scan.runner ? "What it would cost" : "What it cost"}>
            <p className="text-[40px] font-semibold leading-none tracking-tight tabular-nums">
              {scanCost(usage.costUsd)}
            </p>
            <ul className="grid gap-3 text-sm leading-relaxed">
              {duration && <Line label="Took" value={duration} />}
              {tokens > 0 && <Line label="Tokens" value={scanTokens(tokens)} />}
              {usage.turns !== null && <Line label="Turns" value={usage.turns} />}
            </ul>
            <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
              Estimated at list price.{scan.runner ? ` It ran on ${scan.runner.name}, so nothing was billed.` : ""}
            </p>
          </Column>
        )}
      </Card>
    </section>
  );
}
