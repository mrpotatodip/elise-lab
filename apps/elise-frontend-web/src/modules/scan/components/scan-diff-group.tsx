import { ChevronUp, TriangleAlert } from "lucide-react";
import { Badge } from "#/components/ui/badge";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "#/components/ui/collapsible";
import { cn } from "#/lib/utils";
import { SEVERITIES, type DiffEntry } from "../schemas";
import { ScanSeverityBadge } from "./scan-severity-badge";

const TONE = {
  danger: "border-status-danger/25 bg-status-danger-soft",
  warning: "border-status-warning/25 bg-status-warning-soft",
  neutral: "border-border bg-muted/40",
  success: "border-status-success/25 bg-status-success-soft",
} as const;

const RANK = new Map<string | null, number>([...SEVERITIES.map((s, i) => [s, i] as const), [null, SEVERITIES.length]]);

const bySeverity = (a: DiffEntry, b: DiffEntry) => (RANK.get(a.severity) ?? 0) - (RANK.get(b.severity) ?? 0);

type Entry = DiffEntry & { evidence?: string | null };

function DiffRow({ entry }: { entry: Entry }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1 py-2.5 text-sm sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,40%)]">
      <ScanSeverityBadge severity={entry.severity} />
      <span className="font-medium">{entry.title}</span>
      {entry.file && (
        <span className="col-start-2 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere] sm:col-start-3 sm:text-right">
          {entry.file}
          {entry.line ? `:${entry.line}` : ""}
        </span>
      )}
      {entry.evidence && (
        <span className="col-start-2 text-muted-foreground [overflow-wrap:anywhere] sm:col-span-2">
          {entry.evidence}
        </span>
      )}
    </li>
  );
}

export function ScanDiffGroup({
  title,
  note,
  action = null,
  tone,
  entries,
  openByDefault = true,
  alert = false,
}: {
  title: string;
  note: string;
  action?: string | null;
  tone: keyof typeof TONE;
  entries: readonly Entry[];
  openByDefault?: boolean;
  alert?: boolean;
}) {
  return (
    <Collapsible defaultOpen={openByDefault} className={cn("rounded-xl border", TONE[tone])}>
      <div className="grid gap-1 px-4 pt-3 pb-3">
        <h3 className="text-sm font-semibold">
          <CollapsibleTrigger className="group flex min-h-6 w-full items-center gap-2 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {alert && <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />}
            <span>{title}</span>
            <Badge variant="outline" className="tabular-nums">
              {entries.length}
            </Badge>
            <ChevronUp
              aria-hidden="true"
              className="ml-auto size-4 shrink-0 rotate-180 transition-transform group-data-[panel-open]:rotate-0"
            />
          </CollapsibleTrigger>
        </h3>
        <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">{note}</p>
        {action && <p className="max-w-copy text-sm font-medium leading-relaxed">{action}</p>}
      </div>
      <CollapsiblePanel>
        <ul className="divide-y divide-border/70 border-t border-border/70 px-4">
          {entries.toSorted(bySeverity).map((entry) => (
            <DiffRow key={entry.fingerprint} entry={entry} />
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}
