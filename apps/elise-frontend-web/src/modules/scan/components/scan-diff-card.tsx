import { Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { scanDiffQuery } from "../hooks";
import { scanDiffView } from "../utils";
import { ScanDiffGroup } from "./scan-diff-group";
import { ScanModelChangeNote } from "./scan-model-change-note";

export function ScanDiffCard({ scanId, full }: { scanId: string; full: boolean }) {
  const { data } = useSuspenseQuery(scanDiffQuery(scanId));
  const { title, summary, groups } = scanDiffView(data, full);

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1.5">
          <CardTitle>{title}</CardTitle>
          <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
            {data.previousScanId === null
              ? "There is no earlier scan to compare with. Later scans will show what is new or still open."
              : summary}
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
