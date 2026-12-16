import { Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { scanDiffQuery } from "../hooks";
import type { ScanDiff } from "../schemas";
import { scanPlural } from "../utils";
import { ScanDiffGroup } from "./scan-diff-group";
import { ScanModelChangeNote } from "./scan-model-change-note";

type GroupKey = "regressed" | "new" | "notRechecked" | "stillOpen" | "fixed";

type Group = {
  key: GroupKey;
  title: string;
  note: string;
  action: string | null;
  tone: "danger" | "warning" | "neutral" | "success";
  openByDefault: boolean;
};

const GROUPS: readonly Group[] = [
  {
    key: "regressed",
    title: "Came back",
    note: "These were fixed before and appear again.",
    action: "Find what reintroduced them.",
    tone: "danger",
    openByDefault: true,
  },
  {
    key: "new",
    title: "New in this scan",
    note: "Not reported by an earlier scan.",
    action: "Review these first: they are the newest risk.",
    tone: "neutral",
    openByDefault: true,
  },
  {
    key: "notRechecked",
    title: "Not re-checked",
    note: "Reported before, but this scan did not mention them or confirm a fix.",
    action: "Treat them as still open until a scan confirms they are gone.",
    tone: "warning",
    openByDefault: true,
  },
  {
    key: "stillOpen",
    title: "Still open",
    note: "Reported before and seen again.",
    action: null,
    tone: "neutral",
    openByDefault: false,
  },
  {
    key: "fixed",
    title: "Fixed",
    note: "The agent checked the code and the problem is gone.",
    action: null,
    tone: "success",
    openByDefault: false,
  },
];

const CHECKED_NOT_FOUND = {
  title: "Checked, not found",
  note: "The agent looked and did not find it. It stays open on the branch until a person decides it.",
};

function summaryLine(diff: ScanDiff, full: boolean) {
  const parts = [
    diff.regressed.length > 0 && `${scanPlural(diff.regressed.length, "problem came", "problems came")} back`,
    diff.new.length > 0 && `${diff.new.length} new`,
    diff.notRechecked.length > 0 && `${diff.notRechecked.length} not re-checked`,
    diff.fixed.length > 0 && `${diff.fixed.length} ${full ? "checked and not found" : "fixed"}`,
    diff.stillOpen.length > 0 && `${diff.stillOpen.length} still open`,
  ].filter(Boolean);
  return parts.length === 0 ? "Nothing changed." : `${parts.join(", ")}.`;
}

export function ScanDiffCard({ scanId, full }: { scanId: string; full: boolean }) {
  const { data } = useSuspenseQuery(scanDiffQuery(scanId));
  const groups = GROUPS.filter((group) => data[group.key].length > 0).map((group) =>
    full && group.key === "fixed" ? { ...group, ...CHECKED_NOT_FOUND, tone: "neutral" as const } : group,
  );

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1.5">
          <CardTitle>What changed since the previous scan</CardTitle>
          <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
            {data.previousScanId === null
              ? "There is no earlier scan to compare with. Later scans will show what is new or still open."
              : summaryLine(data, full)}
          </p>
          {data.previousScanId !== null && <ScanModelChangeNote scanId={scanId} previousScanId={data.previousScanId} />}
        </div>
        {data.previousScanId !== null && (
          <Link
            to="/scans/$scanId"
            params={{ scanId: data.previousScanId }}
            className="inline-flex min-h-6 items-center rounded-sm text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Open the previous scan
          </Link>
        )}
      </CardHeader>
      {data.previousScanId !== null && (
        <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {groups.map((group) => (
            <ScanDiffGroup
              key={group.key}
              title={group.title}
              note={group.note}
              action={group.action}
              tone={group.tone}
              openByDefault={group.openByDefault}
              alert={group.key === "notRechecked" || group.key === "regressed"}
              entries={data[group.key]}
            />
          ))}
        </CardContent>
      )}
    </Card>
  );
}
