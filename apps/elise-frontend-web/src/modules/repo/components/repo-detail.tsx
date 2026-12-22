import { Suspense, useState, type ComponentProps } from "react";
import { Link } from "@tanstack/react-router";
import {
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseInfiniteQuery,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { useTable } from "@tanstack/react-table";
import { Button as AgentButton } from "@ui-sdk/react/button";
import { ChevronRight, ExternalLink, GitBranch, Search, ShieldCheck, Undo2 } from "lucide-react";
import { Alert, AlertDescription } from "#/components/ui/alert";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { DataTable } from "#/components/ui/data-table";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "#/components/ui/empty";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip";
import { dataTableColumns, dataTableFeatures } from "#/lib/data-table";
import { retryRead, writeProblem } from "#/lib/engine-timeout";
import { repoCommitUrl, repoSiteName } from "#/lib/repo-site-name";
import { cn } from "#/lib/utils";
import { GithubPrivateBadge } from "#/modules/github";
import { reportEvent } from "#/lib/reload-rules";
import { dismissSignal, signalsQuery } from "#/modules/signal";
import { ShellPageHeader } from "#/modules/shell";
import { FindingDiscussionButton } from "#/modules/finding-comment";
import {
  FindingDecisionNote,
  FindingStatusBadge,
  FindingStatusBanner,
  FindingTriageSelect,
  findingGroup,
  findingStatusKey,
} from "#/modules/finding";
import {
  ScanFindingLocation,
  ScanFindingSheet,
  ScanNewDialog,
  ScanSeverityBadge,
  ScanSeverityDots,
  ScanStatusBadge,
  ScanTime,
  ScanVerdictCell,
  byExposureThenSeverity,
  fromRecorded,
  scanAddedLabel,
  scanArchiveNote,
  scanFailure,
  scanNoSummaryText,
  scanPlural,
  useVerdictBlockers,
  type ScanStatus,
} from "#/modules/scan";
import { DEFAULT_SOURCE_PROVIDER_ID, sourceProviderOf } from "#/providers/registry";
import { REPO_COVERED_FIRST_COPY } from "../constants";
import { repoFindingsQuery, repoQuery } from "../hooks";
import type { RepoFinding } from "../schemas";
import {
  repoBranchHistory,
  repoEmptyCopy,
  repoMissedCopy,
  repoName,
  repoNotFullScanIds,
  repoProofSplit,
  repoUntrackedCopy,
  type FindingFilter,
} from "../utils";
import { RepoBranchSwitch } from "./repo-branch-switch";
import { RepoFixPrompt } from "./repo-fix-prompt";
import { RepoRemovePanel } from "./repo-remove-panel";
import { RepoFindingsSkeleton } from "./repo-detail-skeleton";
import { RepoBranchSummary } from "./repo-branch-summary";

const RECENT_SCAN_COUNT = 3;

const unratedOf = (summary: { total: number; severity: Record<string, number> }) =>
  summary.total - Object.values(summary.severity).reduce((sum, count) => sum + count, 0);

const FILTER_VALUES = ["action", "decided", "duplicate", "scan", "all"] as const satisfies readonly FindingFilter[];

const FILTER_COPY = {
  action: { label: "Needs action", note: "Unresolved problems on this branch." },
  decided: { label: "Decided by a person", note: "Marked fixed, dismissed or accepted by someone on your team." },
  duplicate: { label: "Duplicates", note: "Marked as a duplicate of another finding, which carries the problem." },
  scan: { label: "Fixed by a scan", note: "An earlier scan checked the code and the problem was gone." },
  all: { label: "Every finding", note: "Every problem any scan of this branch found." },
} as const satisfies Record<FindingFilter, { label: string; note: string }>;

const inFilter = (f: RepoFinding, value: FindingFilter) =>
  value === "all" ||
  (value === "duplicate"
    ? f.triage?.status === "duplicate"
    : f.triage?.status !== "duplicate" && findingGroup(f.state, f.triage) === value);

const isCoveredElsewhere = (f: RepoFinding) => f.crossCheck?.verdict === "mitigated";

const asFilter = (value: string | null): FindingFilter => FILTER_VALUES.find((filter) => filter === value) ?? "action";

type ScanStarts = ReadonlyMap<string, ScanStatus["createdAt"]>;

function ScanLink({ scanId, starts }: { scanId: string; starts: ScanStarts }) {
  const startedAt = starts.get(scanId);
  return (
    <Link
      to="/scans/$scanId"
      params={{ scanId }}
      className="inline-flex min-h-6 items-center rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {startedAt ? <ScanTime value={startedAt} /> : "Open the scan"}
    </Link>
  );
}

function SheetFact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid content-start gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

const fixedOnOf = (finding: RepoFinding, starts: ScanStarts) =>
  finding.fixedInScanId ? (starts.get(finding.fixedInScanId) ?? null) : null;

function RepoFindingFacts({
  finding,
  starts,
  fullScanId,
}: {
  finding: RepoFinding;
  starts: ScanStarts;
  fullScanId: string | null | undefined;
}) {
  return (
    <>
      <SheetFact label="First seen in">
        <ScanLink scanId={finding.firstSeenScanId} starts={starts} />
      </SheetFact>
      <SheetFact label="Last seen in">
        <ScanLink scanId={finding.scanId} starts={starts} />
      </SheetFact>
      {finding.fixedInScanId && (
        <SheetFact label="Fixed in">
          <ScanLink scanId={finding.fixedInScanId} starts={starts} />
        </SheetFact>
      )}
      {finding.unchecked && (
        <SheetFact label="Latest full scan">
          {fullScanId ? (
            <>
              {repoMissedCopy(finding).lead}, <ScanLink scanId={fullScanId} starts={starts} />. It stays open until a
              person decides it.
            </>
          ) : (
            `${repoMissedCopy(finding).lead}. It stays open until a person decides it.`
          )}
        </SheetFact>
      )}
      {finding.possibleDuplicateOf && (
        <SheetFact label="Possible duplicate">It may repeat another finding in this repository.</SheetFact>
      )}
    </>
  );
}

type FindingRow = {
  finding: RepoFinding;
  selected: boolean;
  open: () => void;
  repoId: string;
  fixedOn: string | null;
  starts: ScanStarts;
  blocks: boolean;
  candidates: ComponentProps<typeof FindingTriageSelect>["candidates"];
  onSaved: ComponentProps<typeof FindingTriageSelect>["onSaved"];
  hintOf: (fingerprint: string) => ComponentProps<typeof FindingTriageSelect>["possibleDuplicate"];
};

const findingColumn = dataTableColumns<FindingRow>();

const severityColumn = findingColumn.display({
  id: "severity",
  header: "Severity",
  meta: { head: "whitespace-nowrap" },
  cell: ({ row }) => {
    const { finding, blocks } = row.original;
    const plainOpen = findingStatusKey(finding.state, finding.triage) === "open";
    return (
      <span className="grid justify-items-start gap-1.5">
        <ScanSeverityBadge severity={finding.severity} />
        {plainOpen ? (
          <span className="sr-only">Open</span>
        ) : (
          <FindingStatusBadge state={finding.state} triage={finding.triage} />
        )}
        {blocks && (
          <Badge
            variant="destructive"
            title="This problem is serious enough that the commit should not ship until it is fixed or a person accepts the risk."
          >
            Blocks shipping
          </Badge>
        )}
      </span>
    );
  },
});

const titleColumn = findingColumn.display({
  id: "finding",
  header: "Finding",
  meta: { head: "w-[36%]" },
  cell: ({ row }) => (
    <>
      <AgentButton
        aria-haspopup="dialog"
        onClick={row.original.open}
        className="rounded-sm text-left font-medium after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {row.original.finding.title}
      </AgentButton>
      {row.original.finding.severity === null && (
        <p className="mt-1 text-sm leading-relaxed">
          <span className="font-medium">What to check:</span> {whatToCheck(row.original.finding)}
        </p>
      )}
      {row.original.finding.unchecked && (
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{repoMissedCopy(row.original.finding).row}</p>
      )}
      <p className="relative z-10 mt-1 flex flex-wrap gap-x-3 text-sm leading-relaxed text-muted-foreground">
        {row.original.finding.firstSeenScanId === row.original.finding.scanId ? (
          <span>
            Seen in <ScanLink scanId={row.original.finding.scanId} starts={row.original.starts} />
          </span>
        ) : (
          <>
            <span>
              First seen <ScanLink scanId={row.original.finding.firstSeenScanId} starts={row.original.starts} />
            </span>
            <span>
              Last seen <ScanLink scanId={row.original.finding.scanId} starts={row.original.starts} />
            </span>
          </>
        )}
      </p>
    </>
  ),
});

const whereColumn = findingColumn.display({
  id: "where",
  header: "Where",
  meta: { head: "whitespace-nowrap" },
  cell: ({ row }) => <ScanFindingLocation file={row.original.finding.file} line={row.original.finding.line} />,
});

const decisionColumn = findingColumn.display({
  id: "decision",
  header: "Your decision",
  meta: { cell: "relative z-10" },
  cell: ({ row }) => {
    const { finding, repoId, fixedOn, candidates, onSaved, hintOf } = row.original;
    return (
      <span className="grid justify-items-start gap-1.5">
        {finding.state !== "fixed_by_code" && (
          <FindingTriageSelect
            finding={finding}
            repoId={repoId}
            candidates={candidates}
            onSaved={onSaved}
            possibleDuplicate={hintOf(finding.fingerprint)}
          />
        )}
        <FindingDecisionNote
          state={finding.state}
          triage={finding.triage}
          fixedOn={fixedOn}
          earlierDecision={finding.earlierDecision}
        />
        <FindingDiscussionButton
          repo={finding.repo}
          fingerprint={finding.fingerprint}
          finding={fromRecorded(finding)}
          status={<FindingStatusBadge state={finding.state} triage={finding.triage} />}
        />
      </span>
    );
  },
});

const openColumn = findingColumn.display({
  id: "open",
  header: () => <span className="sr-only">Open</span>,
  meta: { head: "w-10" },
  cell: () => <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />,
});

const notProvenColumn = findingColumn.display({
  id: "proof",
  header: "Proof",
  meta: { head: "whitespace-nowrap" },
  cell: ({ row }) => {
    const { finding } = row.original;
    return (
      <span className="grid justify-items-start gap-1.5">
        <Badge variant="outline" className="border-dashed">
          Not proven
        </Badge>
        {findingStatusKey(finding.state, finding.triage) !== "open" && (
          <FindingStatusBadge state={finding.state} triage={finding.triage} />
        )}
      </span>
    );
  },
});

const findingColumns = findingColumn.columns([severityColumn, titleColumn, whereColumn, decisionColumn, openColumn]);
const toCheckColumns = findingColumn.columns([notProvenColumn, titleColumn, whereColumn, decisionColumn, openColumn]);

const whatToCheck = (finding: RepoFinding) =>
  finding.plain?.check ?? finding.needs ?? "The scan did not say what to check. Open the row and read the evidence.";

type ProofListProps = {
  title: string;
  note: string;
  empty: string;
  columns: typeof findingColumns;
  rows: FindingRow[];
};

function ProofList({ title, note, empty, columns, rows }: ProofListProps) {
  const table = useTable({
    features: dataTableFeatures,
    columns,
    data: rows,
    getRowId: (row) => row.finding.id,
  });

  return (
    <section aria-label={title} className="border-t">
      <div className="grid gap-1 bg-muted px-6 py-3">
        <h3 className="text-sm font-semibold">
          {title} <span className="font-normal tabular-nums text-muted-foreground">({rows.length})</span>
        </h3>
        <p className="text-sm leading-relaxed text-muted-foreground">{note}</p>
      </div>
      {rows.length === 0 ? (
        <p className="px-6 py-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <DataTable
          table={table}
          rowProps={(row) => ({ className: cn("relative", row.original.selected && "bg-accent") })}
        />
      )}
    </section>
  );
}

type RecentScanRow = ScanStatus & { oneOff: boolean; notFull: boolean; added: string };

const NOT_FULL_COPY =
  "It did not run as a full audit, so it does not count toward the commit's answer or decide what is in the latest full scan.";

const scanColumn = dataTableColumns<RecentScanRow>();

// -----
// An upload app's Scans read zips, not commits: the column names the zip,
// or says the file was removed.
// -----
const zipColumn = scanColumn.display({
  id: "commit",
  header: "Zip",
  meta: { cell: "text-xs text-muted-foreground" },
  cell: ({ row }) => scanArchiveNote(row.original.archive) ?? "-",
});

const recentScanColumnsOf = (zip: boolean) =>
  scanColumn.columns([
    scanColumn.display({
      id: "started",
      header: "Started",
      cell: ({ row }) => (
        <Link
          to="/scans/$scanId"
          params={{ scanId: row.original.scanId }}
          className="inline-flex min-h-6 items-center after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ScanTime value={row.original.createdAt} />
        </Link>
      ),
    }),
    scanColumn.display({
      id: "status",
      header: "Status",
      cell: ({ row }) => <ScanStatusBadge status={row.original.status} />,
    }),
    zip
      ? zipColumn
      : scanColumn.display({
          id: "commit",
          header: "Commit",
          meta: { cell: "font-mono text-xs text-muted-foreground" },
          cell: ({ row }) => (
            <>
              {row.original.commitSha ? row.original.commitSha.slice(0, 7) : "-"}
              {row.original.oneOff && (
                <span
                  className="ml-2 font-sans"
                  title="A one-off scan of this commit. Its findings count toward the commit's answer but are not added to the branch's findings."
                >
                  one-off scan
                </span>
              )}
            </>
          ),
        }),
    scanColumn.display({
      id: "findings",
      header: "Findings",
      cell: ({ row }) => {
        const scan = row.original;
        if (scan.summary) {
          return (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium tabular-nums">{scanPlural(scan.summary.total, "finding", "findings")}</span>
              <ScanSeverityDots counts={scan.summary.severity} />
              {unratedOf(scan.summary) > 0 && (
                <span className="text-xs text-muted-foreground">{unratedOf(scan.summary)} not rated</span>
              )}
              {scan.summary.new > 0 && <span className="text-xs text-muted-foreground">{scan.added}</span>}
              {scan.notFull && (
                <Badge variant="outline" title={NOT_FULL_COPY}>
                  Not a full scan
                  <span className="sr-only">. {NOT_FULL_COPY}</span>
                </Badge>
              )}
            </span>
          );
        }
        if (scan.status === "failed")
          return <span className="text-sm text-status-danger">{scanFailure(scan.error, scan.failureCode).title}</span>;
        return <span className="text-muted-foreground">{scanNoSummaryText(scan.status, scan.verifyOnly)}</span>;
      },
    }),
    scanColumn.display({
      id: "open",
      header: () => <span className="sr-only">Open</span>,
      meta: { head: "w-10" },
      cell: () => <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />,
    }),
  ]);

const RECENT_SCAN_COLUMNS = recentScanColumnsOf(false);
const RECENT_ZIP_SCAN_COLUMNS = recentScanColumnsOf(true);

// -----
// The card takes focus (tabIndex -1) when "Review N problems"
// jumps to it, so the next Tab starts in the list, not at the
// top of the page.
// -----
type RepoFindingsProps = {
  repoId: string;
  branch: string;
  commit: string | undefined;
  history: readonly ScanStatus[];
  fullScanId: string | null | undefined;
  repoLabel: string;
  isApp: boolean;
};

function RepoFindings({ repoId, branch, commit, history, fullScanId, repoLabel, isApp }: RepoFindingsProps) {
  const blockers = useVerdictBlockers(repoId, commit);
  const queryClient = useQueryClient();
  const findingsOptions = repoFindingsQuery(repoId, { branch });
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage } = useSuspenseInfiniteQuery(findingsOptions);
  const [filter, setFilter] = useState<FindingFilter>("action");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | undefined>();
  const decided = (fingerprint: string, triage: RepoFinding["triage"]) =>
    queryClient.setQueryData(
      findingsOptions.queryKey,
      (old) =>
        old && {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            findings: page.findings.map((f) => (f.fingerprint === fingerprint ? { ...f, triage } : f)),
          })),
        },
    );
  const all = data.pages.flatMap((page) => page.findings);
  const loadAll = async () => {
    let pages = data.pages;
    let remaining = hasNextPage;
    while (remaining) {
      const next = await fetchNextPage({ throwOnError: true, cancelRefetch: false });
      pages = next.data?.pages ?? pages;
      remaining = next.hasNextPage;
    }
    return pages.flatMap((page) => page.findings);
  };
  const more = hasNextPage ? "+" : "";
  const countOf = (value: FindingFilter) => all.filter((f) => inFilter(f, value)).length;
  const candidates = all
    .filter((f) => findingGroup(f.state, f.triage) === "action")
    .map((f) => ({ fingerprint: f.fingerprint, title: f.title }));
  const signals = useQuery({ ...signalsQuery(all[0]?.repo ?? ""), enabled: all.length > 0, retry: retryRead });
  const dismiss = useMutation({
    mutationFn: (signalId: string) => dismissSignal({ data: { signalId } }),
    onSuccess: () => reportEvent(queryClient, { type: "hint-dismissed" }),
    onError: (error) => toast.error(writeProblem("We couldn't dismiss that hint.", error)),
  });
  const hintOf = (fingerprint: string) => {
    const finding = all.find((f) => f.fingerprint === fingerprint);
    if (!finding || findingGroup(finding.state, finding.triage) !== "action" || finding.triage) return undefined;
    const signal = signals.data?.find(
      (s) =>
        s.kind === "possible_duplicate" &&
        s.fingerprint === fingerprint &&
        s.relatedFingerprint !== null &&
        candidates.some((c) => c.fingerprint === s.relatedFingerprint),
    );
    const other = candidates.find((c) => c.fingerprint === signal?.relatedFingerprint);
    return signal && other
      ? { fingerprint: other.fingerprint, title: other.title, onDismiss: () => dismiss.mutate(signal.id) }
      : undefined;
  };
  const skippedPairs =
    history.find((scan) => scan.branch === branch && scan.status === "succeeded")?.signalPairsSkipped ?? 0;
  const filterItems = FILTER_VALUES.map((value) => ({
    value,
    label: `${FILTER_COPY[value].label} (${countOf(value)}${more})`,
  }));
  const inGroup = all.filter((f) => inFilter(f, filter));
  const query = search.trim().toLowerCase();
  const matching =
    query === ""
      ? inGroup
      : inGroup.filter((f) => [f.title, f.file ?? "", f.class].some((text) => text.toLowerCase().includes(query)));
  const split = repoProofSplit(
    matching.toSorted(
      (a, b) =>
        Number(blockers.has(b.fingerprint)) - Number(blockers.has(a.fingerprint)) ||
        byExposureThenSeverity(a, b) ||
        Number(isCoveredElsewhere(b)) - Number(isCoveredElsewhere(a)),
    ),
  );
  const findings = [...split.proven, ...split.toCheck];
  const coveredCount = findings.filter(isCoveredElsewhere).length;
  const selectedFinding = selected === undefined ? undefined : all.find((f) => f.id === selected);
  if (selected !== undefined && selectedFinding === undefined) setSelected(undefined);
  const emptyCopy = repoEmptyCopy(filter, hasNextPage);
  const starts: ScanStarts = new Map(history.map((scan) => [scan.scanId, scan.createdAt]));
  const rowOf = (finding: RepoFinding) => ({
    finding,
    selected: finding.id === selected,
    open: () => setSelected(finding.id),
    repoId,
    fixedOn: fixedOnOf(finding, starts),
    starts,
    blocks: blockers.has(finding.fingerprint),
    candidates,
    onSaved: decided,
    hintOf,
  });
  const emptyList = hasNextPage ? "None in the findings loaded so far." : "Nothing here.";

  return (
    <Card
      id="branch-findings"
      tabIndex={-1}
      aria-labelledby="branch-findings-title"
      className="scroll-mt-20 outline-none"
    >
      {" "}
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 pb-7">
        <div className="grid max-w-xl gap-1.5">
          <CardTitle id="branch-findings-title">Findings on this branch</CardTitle>
          <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
            {FILTER_COPY[filter].note}
            {findings.length > 0 && (
              <>
                <br />
                Open a row for details.
              </>
            )}
            {coveredCount > 0 && (
              <>
                <br />
                {REPO_COVERED_FIRST_COPY(coveredCount)}
              </>
            )}
          </p>
          <RepoFixPrompt
            findings={all}
            hasMore={hasNextPage}
            loadAll={loadAll}
            repo={repoLabel}
            branch={isApp ? undefined : branch}
          />
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <div className="relative w-full sm:w-64">
            <Label htmlFor="repo-finding-search" className="sr-only">
              Search this repository's findings by title, file or type
            </Label>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id="repo-finding-search"
              name="search"
              type="search"
              autoComplete="off"
              placeholder="Search findings"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="pl-9"
            />
          </div>
          <Select value={filter} items={filterItems} onValueChange={(next) => setFilter(asFilter(next))}>
            <SelectTrigger aria-label="Show findings" className="h-9 w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {filterItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent className="overflow-hidden p-0">
        {skippedPairs > 0 && (
          <p className="border-b px-6 py-3 text-sm leading-relaxed text-muted-foreground">
            The latest scan did not check {scanPlural(skippedPairs, "pair", "pairs")} of findings for possible
            duplicates, to keep the check short.
          </p>
        )}
        {findings.length === 0 ? (
          <Empty className="py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ShieldCheck />
              </EmptyMedia>
              <EmptyTitle>{query !== "" ? "No findings match" : emptyCopy.title}</EmptyTitle>
              <EmptyDescription>
                {query !== ""
                  ? hasNextPage
                    ? "Only the findings loaded so far were searched. Load more, or clear the search."
                    : "Try different words, or clear the search."
                  : emptyCopy.text}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {query !== "" ? (
                <Button variant="outline" onClick={() => setSearch("")}>
                  Clear search
                </Button>
              ) : (
                filter !== "all" &&
                !hasNextPage && (
                  <Button variant="outline" onClick={() => setFilter("all")}>
                    Show every finding
                  </Button>
                )
              )}
            </EmptyContent>
          </Empty>
        ) : (
          <>
            <ProofList
              title="Proven problems"
              note="A scan showed each one in the code."
              empty={emptyList}
              columns={findingColumns}
              rows={split.proven.map(rowOf)}
            />
            <ProofList
              title="To check"
              note="Not proven. A person has to check each one by hand."
              empty={emptyList}
              columns={toCheckColumns}
              rows={split.toCheck.map(rowOf)}
            />
          </>
        )}
        {hasNextPage && (
          <div className="flex justify-center border-t p-3">
            <Button variant="outline" size="sm" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
              {isFetchingNextPage ? "Loading" : "Load more findings"}
            </Button>
          </div>
        )}
      </CardContent>
      <ScanFindingSheet
        ids={findings.map((f) => f.id)}
        finding={selectedFinding && fromRecorded(selectedFinding)}
        selected={selectedFinding ? selected : undefined}
        onSelect={setSelected}
        status={
          selectedFinding && (
            <FindingStatusBanner
              state={selectedFinding.state}
              triage={selectedFinding.triage}
              fixedOn={fixedOnOf(selectedFinding, starts)}
              earlierDecision={selectedFinding.earlierDecision}
            />
          )
        }
        facts={
          selectedFinding && <RepoFindingFacts finding={selectedFinding} starts={starts} fullScanId={fullScanId} />
        }
        decision={
          selectedFinding &&
          (selectedFinding.state === "fixed_by_code" ? (
            <p className="text-sm text-muted-foreground">No decision is needed: a scan confirmed the fix.</p>
          ) : (
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium">Your decision</span>
              <FindingTriageSelect
                finding={selectedFinding}
                repoId={repoId}
                candidates={candidates}
                onSaved={decided}
                possibleDuplicate={hintOf(selectedFinding.fingerprint)}
              />
            </div>
          ))
        }
        comment={
          selectedFinding && (
            <FindingDiscussionButton
              repo={selectedFinding.repo}
              fingerprint={selectedFinding.fingerprint}
              finding={fromRecorded(selectedFinding)}
              status={<FindingStatusBadge state={selectedFinding.state} triage={selectedFinding.triage} />}
            />
          )
        }
        decisionHint={
          selectedFinding &&
          selectedFinding.state !== "fixed_by_code" && (
            <p className="text-sm leading-normal text-muted-foreground">
              Your choice is added to the discussion with your name.
            </p>
          )
        }
      />
    </Card>
  );
}

type FactProps = { label: string; children: React.ReactNode };

function Fact({ label, children }: FactProps) {
  return (
    <div className="grid gap-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  );
}

type RepoDetailProps = { repoId: string; branchId?: string };

export function RepoDetail({ repoId, branchId }: RepoDetailProps) {
  const { data: repo } = useSuspenseQuery(repoQuery(repoId));
  const oldest = repo.history.at(-1);
  const current = repo.branches.find((branch) => branch.id === branchId);
  const open = current?.open ?? repo.open;
  const untracked = repoUntrackedCopy(repo.history);
  const branchScans = current ? repoBranchHistory(repo.history, current) : repo.history;
  const otherScans = repo.history.length - branchScans.length;
  const recentScans = branchScans.slice(0, RECENT_SCAN_COUNT);
  const olderScans = branchScans.length - recentScans.length;
  const newestScan = branchScans[0];
  const github = repo.url.replace(/\.git$/, "").replace(/\/$/, "");
  const site = repoSiteName(repo.url);
  const notFull = current ? repoNotFullScanIds(current, branchScans) : new Set<string>();
  const fullScan = current?.fullScanId ? branchScans.find((scan) => scan.scanId === current.fullScanId) : undefined;
  const recentRows = recentScans.map((scan) => ({
    ...scan,
    oneOff: Boolean(current && !scan.branchId && scan.commitSha),
    notFull: notFull.has(scan.scanId),
    added: scanAddedLabel(scan, repo.history, scan.summary?.new ?? 0),
  }));
  // -----
  // An upload app has one hidden branch and no page elsewhere: no branch
  // switch, no link out, and its zips (with upload and remove) from the
  // provider's own panel. Its latest version is a zip, not a commit.
  // -----
  const source = sourceProviderOf(repo.provider ?? DEFAULT_SOURCE_PROVIDER_ID);
  const isApp = source.capabilities.isArchive;
  const latestZip = isApp ? scanArchiveNote((fullScan ?? newestScan)?.archive) : null;
  const recentTable = useTable({
    features: dataTableFeatures,
    columns: isApp ? RECENT_ZIP_SCAN_COLUMNS : RECENT_SCAN_COLUMNS,
    data: recentRows,
    getRowId: (scan) => scan.scanId,
  });
  const hasCodeHost = !isApp;

  const header = (
    <ShellPageHeader
      title={repoName(repo.url)}
      badges={<GithubPrivateBadge isPrivate={repo.isPrivate} />}
      below={
        <div className="grid gap-3">
          {current && hasCodeHost && (
            <div className="flex min-w-0 items-center gap-2">
              <RepoBranchSwitch repoId={repoId} branches={repo.branches} current={current} />
              <Tooltip>
                <TooltipTrigger
                  render={
                    <a
                      href={`${github}/tree/${encodeURI(current.name)}`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open this branch on ${site}`}
                      className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  }
                >
                  <ExternalLink aria-hidden="true" className="size-4" />
                </TooltipTrigger>
                <TooltipContent>Open this branch on {site}</TooltipContent>
              </Tooltip>
            </div>
          )}
          {current ? (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm leading-relaxed text-muted-foreground">
              {newestScan ? (
                <>
                  <ScanStatusBadge
                    status={(notFull.has(newestScan.scanId) ? (fullScan ?? newestScan) : newestScan).status}
                  />
                  {notFull.has(newestScan.scanId) ? (
                    <>
                      <span>
                        {fullScan ? (
                          <>
                            Latest full scan <ScanTime value={fullScan.createdAt} />
                          </>
                        ) : (
                          "No full scan yet"
                        )}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Newer scan <ScanTime value={newestScan.createdAt} /> (not full)
                      </span>
                    </>
                  ) : (
                    <span>
                      Last scan <ScanTime value={newestScan.createdAt} />
                    </span>
                  )}
                </>
              ) : (
                <span>Never scanned</span>
              )}
              {latestZip !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Zip {latestZip}</span>
                </>
              )}
              {current.latestCommit && hasCodeHost && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Commit{" "}
                    <a
                      href={repoCommitUrl(repo.url, current.latestCommit)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-6 items-center rounded-sm font-mono text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {current.latestCommit.slice(0, 7)}
                      <span className="sr-only"> (opens on {site})</span>
                    </a>
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{scanPlural(branchScans.length, "scan", "scans")}</span>
            </p>
          ) : (
            <dl className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-3">
              <Fact label="Scans">{repo.scans}</Fact>
              <Fact label="Latest scan">
                <span className="flex flex-wrap items-center gap-2">
                  {repo.lastScanStatus && <ScanStatusBadge status={repo.lastScanStatus} />}
                  <ScanTime value={repo.lastScanAt} />
                </span>
              </Fact>
              <Fact label="First scanned">
                <ScanTime value={oldest?.createdAt} />
              </Fact>
            </dl>
          )}
        </div>
      }
    >
      {!current && hasCodeHost && (
        <a
          href={github}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-6 items-center gap-1.5 rounded-sm text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ExternalLink aria-hidden="true" className="size-3.5" />
          Open on {site}
        </a>
      )}
      {isApp ? (
        <ScanNewDialog label="Scan a zip" size="default" repo={repo.url} provider={source.id} repoId={repoId} />
      ) : (
        <ScanNewDialog
          label={current ? "Scan this branch" : "Scan"}
          size="default"
          repo={repo.url}
          startBranch={current?.name}
        />
      )}
    </ShellPageHeader>
  );

  const body = (
    <>
      {source.RepoPanel !== null && <source.RepoPanel repoId={repoId} />}

      {current && (
        <RepoBranchSummary
          open={open}
          scans={recentScans}
          verdict={
            current.latestCommit && (
              <ScanVerdictCell
                repoId={repoId}
                commit={current.latestCommit}
                repoUrl={repo.url}
                branchOpen={open.total}
                findingsHref="#branch-findings"
              />
            )
          }
        />
      )}

      {open.regressed > 0 && (
        <Alert variant="destructive">
          <Undo2 />
          <AlertDescription>
            <span className="font-medium">
              {scanPlural(open.regressed, "problem came", "problems came")} back after being fixed.
            </span>{" "}
            A scan reported {open.regressed === 1 ? "it" : "them"} again. Find the change that brought{" "}
            {open.regressed === 1 ? "it" : "them"} back.
          </AlertDescription>
        </Alert>
      )}

      {current ? (
        <Suspense key={`${repoId}:${current.name}`} fallback={<RepoFindingsSkeleton />}>
          <RepoFindings
            repoId={repoId}
            branch={current.name}
            commit={current.latestCommit ?? undefined}
            history={repo.history}
            fullScanId={current.fullScanId}
            repoLabel={repoName(repo.url)}
            isApp={isApp}
          />
        </Suspense>
      ) : (
        <Card>
          <CardContent className="py-10">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <GitBranch />
                </EmptyMedia>
                <EmptyTitle>{untracked.title}</EmptyTitle>
                <EmptyDescription>{untracked.description}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="gap-1.5 pb-7">
          <CardTitle>Recent scans</CardTitle>
          <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
            The latest {current ? "scans of this branch" : "scans of this repository"}. Open one for its report and what
            changed.
          </p>
        </CardHeader>
        <CardContent className="overflow-hidden p-0">
          <DataTable table={recentTable} rowProps={() => ({ className: "relative" })} />
          {(olderScans > 0 || otherScans > 0) && (
            <p className="border-t px-6 py-3 text-sm leading-relaxed text-muted-foreground">
              {olderScans > 0 &&
                `${scanPlural(olderScans, "older scan", "older scans")} of this ${current ? "branch" : "repository"}. `}
              {otherScans > 0 && `${scanPlural(otherScans, "scan", "scans")} of other branches, tags or commits. `}
              <Link
                to="/scans"
                className="inline-flex min-h-6 items-center rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                See every scan
              </Link>
            </p>
          )}
        </CardContent>
      </Card>

      <RepoRemovePanel repoId={repoId} name={repoName(repo.url)} isArchive={isApp} removedAt={repo.removedAt} />
    </>
  );

  return (
    <>
      {header}
      {body}
    </>
  );
}
