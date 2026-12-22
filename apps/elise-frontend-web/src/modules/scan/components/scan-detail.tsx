import { Suspense, useState } from "react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { ChevronRight, CircleAlert, FileText, LoaderCircle, OctagonX } from "lucide-react";
import { Alert, AlertDescription } from "#/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { SkeletonBar } from "#/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "#/components/ui/tabs";
import { refreshProblem } from "#/lib/engine-failure";
import { GithubPrivateBadge } from "#/modules/github";
import { REPORT_FILE } from "#/modules/shared";
import { ShellPageHeader } from "#/modules/shell";
import { SCAN_STEP_COPY } from "../constants";
import { isScanActive, scanFileQuery, scanQuery } from "../hooks";
import type { ScanStatus } from "../schemas";
import {
  hasScanComparison,
  isMissingScanFile,
  retryScanFile,
  scanBytes,
  scanCost,
  scanFailure,
  scanFindingsPanel,
  scanNothingReportedText,
  scanPartialNote,
  scanPlural,
  scanProfileNote,
  scanRepoName,
  scanScopeNote,
} from "../utils";
import { ScanBranchScans } from "./scan-branch-scans";
import { ScanChangeAlerts } from "./scan-change-alerts";
import { ScanDiffSkeleton, ScanFindingsTableSkeleton } from "./scan-detail-skeleton";
import { ScanDiffCard } from "./scan-diff-card";
import { ScanFindingsTable, type DiffFindingDecision } from "./scan-findings-table";
import { ScanFixCheckCard } from "./scan-fix-check-card";
import { ScanHeaderMeta } from "./scan-header-meta";
import { ScanMarkdown } from "./scan-markdown";
import { ScanNewDialog } from "./scan-new-dialog";
import { ScanResumeButton } from "./scan-resume-button";
import { ScanRunDetails } from "./scan-run-details";
import { canStopScan, ScanStopButton } from "./scan-stop-button";
import { ScanSummary } from "./scan-summary";
import { ScanTrace } from "./scan-trace";

const DEFAULT_FILE = REPORT_FILE;

function ScanFileViewer({ scanId, file }: { scanId: string; file: string }) {
  const { data, isPending, error } = useQuery({ ...scanFileQuery(scanId, file), retry: retryScanFile });

  if (isPending) return <SkeletonBar className="m-5 h-64" />;
  if (error) {
    return isMissingScanFile(error) ? (
      <p className="p-5 text-sm leading-relaxed text-muted-foreground">
        {file} is listed for this scan, but its contents are not in storage. Run the scan again to make a new one.
      </p>
    ) : (
      <p className="p-5 text-sm text-destructive">
        We could not load {file}: {refreshProblem(error)}
      </p>
    );
  }
  if (data.trim() === "") return <p className="p-5 text-sm text-muted-foreground">{file} is empty.</p>;
  if (file.endsWith(".md")) return <ScanMarkdown source={data} />;
  return (
    <pre className="max-h-[70vh] overflow-auto bg-background/50 p-5 font-mono text-[13px] leading-relaxed whitespace-pre-wrap">
      {data}
    </pre>
  );
}

function ScanStatusNotice({ scan }: { scan: ScanStatus }) {
  if (scan.status === "failed") {
    const failure = scanFailure(scan.error, scan.failureCode);
    return (
      <Alert variant="destructive">
        <OctagonX />
        <div className="grid gap-1">
          <AlertDescription className="font-medium">{failure.title}</AlertDescription>
          <AlertDescription className="max-w-copy">
            {scan.usage && scan.usage.costUsd > 0
              ? scan.runner
                ? `Before it stopped it used ${scanCost(scan.usage.costUsd)} of your Claude, at list price. Elise billed nothing. `
                : `It used ${scanCost(scan.usage.costUsd)} before stopping. `
              : ""}
            {failure.advice}
          </AlertDescription>
          {failure.detail && (
            <Collapsible className="mt-1 text-xs">
              <CollapsibleTrigger className="group flex min-h-6 w-fit cursor-pointer items-center gap-1 rounded-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <ChevronRight aria-hidden="true" className="size-3 group-aria-expanded:rotate-90" />
                Technical detail
              </CollapsibleTrigger>
              <CollapsiblePanel hiddenUntilFound>
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-background/60 p-3 font-mono [overflow-wrap:anywhere]">
                  {failure.detail}
                </pre>
              </CollapsiblePanel>
            </Collapsible>
          )}
        </div>
      </Alert>
    );
  }
  if (scan.status === "stopped") {
    return (
      <Alert>
        <OctagonX />
        <div className="grid gap-1">
          <AlertDescription className="font-medium">You stopped this scan.</AlertDescription>
          <AlertDescription>
            It kept no report and no findings, and it does not count toward a Verdict. Start a new scan when you are
            ready.
          </AlertDescription>
        </div>
      </Alert>
    );
  }
  if (scan.status === "queued" || scan.status === "running") {
    const step = scan.step ? SCAN_STEP_COPY[scan.step] : null;
    return (
      <Alert variant="info">
        <LoaderCircle className="animate-spin" />
        <div className="grid gap-1">
          <AlertDescription className="font-medium">
            {scan.status === "queued" ? "Waiting for a free slot to start." : (step?.label ?? "Scanning.")}
          </AlertDescription>
          <AlertDescription className="max-w-copy">
            {step?.note ?? "A scan usually takes a few minutes."} This page updates by itself. You can leave and come
            back.
          </AlertDescription>
        </div>
      </Alert>
    );
  }
  const note =
    scan.status === "succeeded" ? (scanProfileNote(scan.profile, scan.profileMet) ?? scanPartialNote(scan)) : null;
  const scope = scanScopeNote(scan);
  if (scope) {
    return (
      <Alert variant="warning">
        <CircleAlert />
        <div className="grid gap-1">
          <AlertDescription className="font-medium">{scope.title}</AlertDescription>
          <AlertDescription className="max-w-copy">{scope.detail}</AlertDescription>
        </div>
      </Alert>
    );
  }
  if (note) {
    return (
      <Alert variant="warning">
        <CircleAlert />
        <div className="grid gap-1">
          <AlertDescription className="font-medium">{note.title}</AlertDescription>
          <AlertDescription className="max-w-copy">{note.detail}</AlertDescription>
        </div>
      </Alert>
    );
  }
  return null;
}

function findingsDescription(scan: ScanStatus) {
  const { summary } = scan;
  if (!summary) return "What the scan reported. Open a row for the impact, evidence and fix.";
  if (summary.total === 0) return scanNothingReportedText(scan.profileMet);
  const confirmed = summary.total - summary.needsValidation;
  return `${scanPlural(summary.total, "finding", "findings")}: ${confirmed} confirmed, ${summary.needsValidation} need a person to check. Open a row for the impact, evidence and fix.`;
}

// -----
// A scan report: a header with the branch and one line about the run, then
// what this scan found (its tiles, what changed, its findings), and last the
// things that matter less (the scans around it, how it was set up, the files).
// Whether the commit can ship is the branch page's answer, not one scan's, so
// it is not repeated here.
// -----
export function ScanDetail({ scanId, diffDecision }: { scanId: string; diffDecision?: DiffFindingDecision }) {
  const { data: scan } = useSuspenseQuery(scanQuery(scanId));
  const [picked, setPicked] = useState(DEFAULT_FILE);
  const files = scan.files ?? [];
  const file = files.includes(picked) ? picked : (files[0] ?? DEFAULT_FILE);
  const { owner, name } = scanRepoName(scan.repo, scan.scanId);
  const sizes = new Map((scan.artifacts ?? []).map((artifact) => [artifact.name, artifact.sizeBytes]));
  const findingsPanel = scanFindingsPanel(scan);
  const succeeded = scan.status === "succeeded";

  return (
    <>
      <ShellPageHeader
        title={
          <>
            {owner && <span className="text-muted-foreground">{owner}/</span>}
            {name}
          </>
        }
        badges={<GithubPrivateBadge isPrivate={scan.isPrivate} />}
        below={<ScanHeaderMeta scan={scan} />}
      >
        <ScanResumeButton scan={scan} />
        {canStopScan(scan) && (
          <ScanStopButton scanId={scan.scanId} repoId={scan.repoId} onRunner={Boolean(scan.runner)} size="default" />
        )}
        {scan.archive ? (
          <ScanNewDialog
            label="Scan a zip again"
            size="default"
            variant="outline"
            repo={scan.repo}
            provider="upload"
            repoId={scan.repoId}
          />
        ) : (
          <ScanNewDialog
            label={scan.branch ? "Scan this branch again" : "Scan again"}
            size="default"
            variant="outline"
            repo={scan.repo}
            startBranch={scan.branch ?? undefined}
            startRef={scan.branch ? undefined : (scan.ref ?? undefined)}
          />
        )}
      </ShellPageHeader>

      <ScanStatusNotice scan={scan} />

      {isScanActive(scan.status) && (
        <>
          {findingsPanel === "live" && (
            <Card>
              <CardHeader className="gap-1.5">
                <CardTitle>Findings so far</CardTitle>
                <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
                  Found so far, still being checked. They can change before the Report.
                </p>
              </CardHeader>
              <CardContent className="overflow-hidden p-0">
                <Suspense fallback={<ScanFindingsTableSkeleton />}>
                  <ScanFindingsTable
                    scanId={scanId}
                    repoId={scan.repoId}
                    repoLabel={owner ? `${owner}/${name}` : name}
                    commit={scan.commitSha ?? undefined}
                    live
                  />
                </Suspense>
              </CardContent>
            </Card>
          )}
          <ScanTrace scan={scan} />
        </>
      )}

      {succeeded && (
        <>
          <ScanSummary scan={scan} />
          {hasScanComparison(scan) && !scan.fixCheckOf && <ScanChangeAlerts scanId={scanId} />}
          {hasScanComparison(scan) && (
            <Suspense fallback={<ScanDiffSkeleton />}>
              {scan.fixCheckOf ? (
                <ScanFixCheckCard scanId={scanId} />
              ) : (
                <ScanDiffCard scanId={scanId} full={scan.skill === "full"} />
              )}
            </Suspense>
          )}
          {scan.summary && !scan.branchId && !scan.fixCheckOf && (
            <Card>
              <CardHeader className="gap-1.5">
                <CardTitle>No history to compare with</CardTitle>
                <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
                  {scan.untrackedReason
                    ? `This scan has no History: ${scan.untrackedReason}`
                    : scan.ref
                      ? `Elise does not track ${scan.ref}, so this scan has no earlier scans to compare with.`
                      : "This scan has no earlier scans to compare with."}
                </p>
              </CardHeader>
            </Card>
          )}
          {findingsPanel === "report" && (
            <Card>
              <CardHeader className="gap-1.5">
                <CardTitle>Findings</CardTitle>
                <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">{findingsDescription(scan)}</p>
              </CardHeader>
              <CardContent className="overflow-hidden p-0">
                <Suspense fallback={<ScanFindingsTableSkeleton />}>
                  <ScanFindingsTable
                    scanId={scanId}
                    repoId={scan.repoId}
                    repo={scan.repo}
                    diffDecision={scan.kind === "diff" ? diffDecision : undefined}
                    repoLabel={owner ? `${owner}/${name}` : name}
                    commit={scan.commitSha ?? undefined}
                    commitTotals={scan.commitTotals}
                    searchIncomplete={scan.profileMet === "none"}
                  />
                </Suspense>
              </CardContent>
            </Card>
          )}
          <ScanBranchScans scan={scan} />
        </>
      )}

      <ScanRunDetails scan={scan} />

      {succeeded && (
        <Card>
          <Tabs value={file} onValueChange={(next) => setPicked(files.find((item) => item === next) ?? DEFAULT_FILE)}>
            <CardHeader className="gap-3">
              <div className="grid gap-1.5">
                <CardTitle>Files</CardTitle>
                <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
                  {scan.verifyOnly
                    ? "What the fix check saved. REPORT.md is the written summary."
                    : "What the scan saved. REPORT.md is the written summary; findings.json is the same findings as data."}
                </p>
              </div>
              <TabsList aria-label="Report files">
                {files.map((item) => (
                  <TabsTrigger key={item} value={item} className="font-mono">
                    <FileText />
                    {item}
                    {sizes.has(item) && (
                      <span className="font-sans text-xs text-muted-foreground">{scanBytes(sizes.get(item) ?? 0)}</span>
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>
            </CardHeader>
            <CardContent className="overflow-hidden p-0">
              {files.map((item) => (
                <TabsContent key={item} value={item}>
                  <ScanFileViewer scanId={scanId} file={item} />
                </TabsContent>
              ))}
            </CardContent>
          </Tabs>
        </Card>
      )}

      {!isScanActive(scan.status) && <ScanTrace scan={scan} />}
    </>
  );
}
