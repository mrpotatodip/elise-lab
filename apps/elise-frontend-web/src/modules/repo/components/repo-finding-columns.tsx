import type { ComponentProps, ReactNode } from "react";
import { Button as AgentButton } from "@ui-sdk/react/button";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Checkbox } from "#/components/ui/checkbox";
import { dataTableColumns } from "#/lib/data-table";
import { FindingDecisionNote, FindingTriageSelect, findingStatusKey, type PossibleDuplicate } from "#/modules/finding";
import { ScanFindingLocation, ScanSeverityBadge, ScanTime } from "#/modules/scan";
import type { RepoFinding } from "../schemas";
import { repoMissedCopy } from "../utils";

type TriageProps = ComponentProps<typeof FindingTriageSelect>;

export type RepoFindingRow = {
  finding: RepoFinding;
  selected: boolean;
  open: () => void;
  repoId: string;
  fixedOn: string | null;
  lastSeen: string | undefined;
  blocks: boolean;
  candidates: TriageProps["candidates"];
  onSaved: TriageProps["onSaved"];
  hint: PossibleDuplicate | undefined;
  ticked: boolean;
  onTick?: (on: boolean) => void;
  fold?: { label: string; expanded: boolean; toggle: () => void };
  foldedUnder?: { title: string; pending: boolean; confirm: () => void };
};

const BLOCKS_COPY =
  "This problem is serious enough that the commit should not ship until it is fixed or a person accepts the risk.";

const column = dataTableColumns<RepoFindingRow>();

const tickColumn = column.display({
  id: "tick",
  header: () => <span className="sr-only">Select</span>,
  meta: { head: "w-12 pr-0", cell: "relative z-10 py-2.5 pl-3 pr-0" },
  cell: ({ row }) => {
    const { finding, ticked, onTick } = row.original;
    if (!onTick) return null;
    return (
      <Checkbox
        className="relative mx-auto mt-0 cursor-pointer after:absolute after:-inset-2"
        aria-label={`Select ${finding.title}`}
        checked={ticked}
        onCheckedChange={(on) => onTick(on)}
      />
    );
  },
});

const severityColumn = column.display({
  id: "severity",
  header: "Severity",
  meta: { head: "w-32", cell: "py-2.5" },
  cell: ({ row }) => <ScanSeverityBadge severity={row.original.finding.severity} />,
});

const proofColumn = column.display({
  id: "proof",
  header: "Proof",
  meta: { head: "w-32", cell: "py-2.5" },
  cell: () => (
    <Badge variant="outline" className="border-dashed">
      Not proven
    </Badge>
  ),
});

function FindingFacts({ row }: { row: RepoFindingRow }) {
  const { finding, blocks, hint, fold, foldedUnder, lastSeen } = row;
  const facts: { key: string; fact: ReactNode }[] = [];
  if (blocks)
    facts.push({
      key: "blocks",
      fact: (
        <span title={BLOCKS_COPY} className="font-medium text-status-danger">
          Blocks shipping
        </span>
      ),
    });
  if (findingStatusKey(finding.state, finding.triage) === "came_back")
    facts.push({ key: "back", fact: <span className="font-medium text-status-danger">Came back</span> });
  if (foldedUnder || (hint && !fold)) facts.push({ key: "duplicate", fact: "Possible duplicate" });
  if (finding.unchecked) facts.push({ key: "missed", fact: repoMissedCopy(finding).row });
  if (finding.severity === null)
    facts.push({
      key: "check",
      fact: `What to check: ${finding.plain?.check ?? finding.needs ?? "the scan did not say, so read the evidence."}`,
    });
  else if (lastSeen)
    facts.push({
      key: "seen",
      fact: (
        <>
          Last seen <ScanTime value={lastSeen} />
        </>
      ),
    });

  return (
    <p className="min-w-0 truncate text-sm leading-relaxed text-muted-foreground">
      {facts.map(({ key, fact }, index) => (
        <span key={key}>
          {index > 0 && " · "}
          {fact}
        </span>
      ))}
    </p>
  );
}

const titleColumn = column.display({
  id: "finding",
  header: "Finding",
  meta: { cell: "py-2.5" },
  cell: ({ row }) => {
    const { finding, open, fold, foldedUnder } = row.original;
    const Chevron = fold?.expanded ? ChevronDown : ChevronRight;
    return (
      <div className={foldedUnder ? "border-l-2 border-input pl-4" : undefined}>
        <AgentButton
          aria-haspopup="dialog"
          title={finding.title}
          onClick={open}
          className="block max-w-full truncate rounded-sm text-left font-medium leading-relaxed after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {finding.title}
        </AgentButton>
        <div className="flex min-w-0 items-center gap-3">
          {fold && (
            <AgentButton
              aria-expanded={fold.expanded}
              aria-label={`${fold.label} of ${finding.title}`}
              onClick={fold.toggle}
              className="relative z-10 inline-flex min-h-6 shrink-0 items-center gap-1 rounded-sm text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Chevron aria-hidden="true" className="size-3.5" />
              {fold.label}
            </AgentButton>
          )}
          <FindingFacts row={row.original} />
        </div>
      </div>
    );
  },
});

const whereColumn = column.display({
  id: "where",
  header: "Where",
  meta: { head: "w-40", cell: "py-2.5" },
  cell: ({ row }) => <ScanFindingLocation file={row.original.finding.file} line={row.original.finding.line} />,
});

const decisionColumn = column.display({
  id: "decision",
  header: "Your decision",
  meta: { head: "w-56", cell: "relative z-10 py-2.5" },
  cell: ({ row }) => {
    const { finding, repoId, fixedOn, candidates, onSaved, hint, foldedUnder } = row.original;
    if (foldedUnder)
      return (
        <span className="flex items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={foldedUnder.pending}
            aria-label={`Duplicate: mark ${finding.title} as a duplicate of ${foldedUnder.title}`}
            onClick={foldedUnder.confirm}
          >
            Duplicate
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={foldedUnder.pending}
            aria-label={`Keep both: ${finding.title} is its own finding`}
            onClick={hint?.onDismiss}
          >
            Keep both
          </Button>
        </span>
      );
    return (
      <span className="grid justify-items-start gap-1.5">
        {finding.state !== "fixed_by_code" && (
          <FindingTriageSelect finding={finding} repoId={repoId} candidates={candidates} onSaved={onSaved} />
        )}
        <FindingDecisionNote
          state={finding.state}
          triage={finding.triage}
          fixedOn={fixedOn}
          earlierDecision={finding.earlierDecision}
        />
      </span>
    );
  },
});

const openColumn = column.display({
  id: "open",
  header: () => <span className="sr-only">Open</span>,
  meta: { head: "w-12 pl-0", cell: "py-2.5 pl-0" },
  cell: () => <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />,
});

export const repoFindingColumns = column.columns([
  tickColumn,
  severityColumn,
  titleColumn,
  whereColumn,
  decisionColumn,
  openColumn,
]);

export const repoToCheckColumns = column.columns([
  tickColumn,
  proofColumn,
  titleColumn,
  whereColumn,
  decisionColumn,
  openColumn,
]);
