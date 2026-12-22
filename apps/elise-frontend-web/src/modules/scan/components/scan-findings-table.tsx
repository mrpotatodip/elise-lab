import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useTable } from "@tanstack/react-table";
import type { CommitTotals } from "@repo/contracts/elise";
import { Button as AgentButton } from "@ui-sdk/react/button";
import { ChevronRight, ShieldCheck } from "lucide-react";
import { Badge } from "#/components/ui/badge";
import { DataTable } from "#/components/ui/data-table";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "#/components/ui/empty";
import { dataTableColumns, dataTableFeatures } from "#/lib/data-table";
import { cn } from "#/lib/utils";
import { SCAN_FINDING_STATE_COPY } from "../constants";
import { scanFindingsQuery, scanKeys } from "../hooks";
import type { Finding } from "../schemas";
import { byExposureThenSeverity, scanFindingsPrompt, scanFixCopiedText, scanPlural, scanReportedLabel } from "../utils";
import { ScanFindingCopy } from "./scan-finding-copy";
import { ScanFindingLocation } from "./scan-finding-location";
import { ScanFindingSheet } from "./scan-finding-sheet";
import { ScanSeverityBadge } from "./scan-severity-badge";

type FindingRow = { finding: Finding; reported: string | null; selected: boolean; open: () => void };

const column = dataTableColumns<FindingRow>();

const columns = column.columns([
  column.display({
    id: "severity",
    header: "Severity",
    meta: { head: "whitespace-nowrap" },
    cell: ({ row }) => {
      const { state, severity } = row.original.finding;
      return (
        <span className="grid justify-items-start gap-1.5">
          <ScanSeverityBadge severity={severity} />
          {state === "confirmed" ? (
            <span className="sr-only">{SCAN_FINDING_STATE_COPY[state].label}</span>
          ) : (
            <Badge variant={state === "needs_validation" ? "warning" : "neutral"}>
              {SCAN_FINDING_STATE_COPY[state].label}
            </Badge>
          )}
        </span>
      );
    },
  }),
  column.display({
    id: "finding",
    header: "Finding",
    meta: { head: "w-[50%]" },
    cell: ({ row }) => {
      const { finding, reported, open } = row.original;
      if (!finding.detail) return <span className="font-medium">{finding.title}</span>;
      return (
        <span className="grid justify-items-start gap-1">
          <AgentButton
            aria-haspopup="dialog"
            onClick={open}
            className="min-h-6 rounded-sm text-left font-medium after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {finding.title}
          </AgentButton>
          {reported && <span className="text-xs text-muted-foreground">{reported}</span>}
        </span>
      );
    },
  }),
  column.display({
    id: "where",
    header: "Where",
    meta: { head: "whitespace-nowrap" },
    cell: ({ row }) => (
      <ScanFindingLocation
        file={row.original.finding.place?.file ?? null}
        line={row.original.finding.place?.line ?? null}
      />
    ),
  }),
  column.display({
    id: "open",
    header: () => <span className="sr-only">Open</span>,
    meta: { head: "w-10" },
    cell: ({ row }) =>
      row.original.finding.detail ? <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" /> : null,
  }),
]);

function ScanFindingDecisionLink({ repoId }: { repoId: string | undefined }) {
  if (!repoId) return null;
  return (
    <p className="text-xs text-muted-foreground">
      Decide whether to fix, dismiss or accept it on the{" "}
      <Link
        to="/repos/$repoId"
        params={{ repoId }}
        className="rounded-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        repository page
      </Link>
      .
    </p>
  );
}

export type DiffFindingDecision = (input: {
  finding: Finding;
  repo: string;
  repoId: string;
  onSaved: () => void;
}) => ReactNode;

type ScanFindingsTableProps = {
  scanId: string;
  repoId?: string;
  repo?: string;
  diffDecision?: DiffFindingDecision;
  repoLabel?: string;
  commit?: string;
  commitTotals?: CommitTotals;
  live?: boolean;
  searchIncomplete?: boolean;
};

export function ScanFindingsTable(props: ScanFindingsTableProps) {
  const { scanId, repoId, repo, diffDecision, repoLabel, commit, commitTotals } = props;
  const queryClient = useQueryClient();
  const { live = false, searchIncomplete = false } = props;
  const { data } = useSuspenseQuery(scanFindingsQuery(scanId, live));
  const [selected, setSelected] = useState<string | undefined>();
  const sorted = data.toSorted((a, b) =>
    byExposureThenSeverity(
      { severity: a.severity, needsLogin: a.detail?.needsLogin },
      { severity: b.severity, needsLogin: b.detail?.needsLogin },
    ),
  );
  const rows = sorted.map((finding, index) => ({
    finding,
    reported: commitTotals && finding.fingerprint ? scanReportedLabel(commitTotals, finding.fingerprint) : null,
    selected: String(index) === selected,
    open: () => setSelected(String(index)),
  }));
  const table = useTable({ features: dataTableFeatures, columns, data: rows, getRowId: (_, index) => String(index) });

  if (data.length === 0 && live) {
    return (
      <Empty className="py-12">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ShieldCheck />
          </EmptyMedia>
          <EmptyTitle>Nothing verified yet</EmptyTitle>
          <EmptyDescription>
            A finding shows here as soon as it is checked. This page updates by itself.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (data.length === 0) {
    return (
      <Empty className="py-12">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ShieldCheck />
          </EmptyMedia>
          <EmptyTitle>{searchIncomplete ? "No findings, search not complete" : "No findings recorded"}</EmptyTitle>
          <EmptyDescription>
            {searchIncomplete
              ? "The search was not complete, so this is not a clean result. Run the Scan again."
              : "The scan finished without reporting a problem. That is not proof the code is safe: it only covers what the review looked at."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const fix = scanFindingsPrompt(sorted, { repo: repoLabel, commit });

  return (
    <>
      {fix && !live && (
        <div className="flex justify-end border-b px-5 py-3">
          <ScanFindingCopy
            text={fix.text}
            label={`Copy fix prompt (${scanPlural(fix.copied, "finding", "findings")})`}
            copied={scanFixCopiedText(fix.copied, fix.skipped)}
          />
        </div>
      )}
      <DataTable
        table={table}
        rowProps={(row) => ({ className: cn("relative", row.original.selected && "bg-accent") })}
      />
      <ScanFindingSheet
        ids={sorted.map((_, index) => String(index))}
        finding={selected === undefined ? undefined : sorted[Number(selected)]}
        selected={selected}
        onSelect={setSelected}
        decision={
          live ? undefined : diffDecision && repo && repoId ? (
            sorted[Number(selected)] &&
            diffDecision({
              finding: sorted[Number(selected)],
              repo,
              repoId,
              onSaved: () => void queryClient.invalidateQueries({ queryKey: scanKeys.findings(scanId) }),
            })
          ) : (
            <ScanFindingDecisionLink repoId={repoId} />
          )
        }
      />
    </>
  );
}
