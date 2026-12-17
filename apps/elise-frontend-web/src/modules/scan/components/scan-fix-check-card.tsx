import { useSuspenseQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { scanDiffQuery } from "../hooks";
import { scanFixCheckView } from "../utils";
import { ScanDiffGroup } from "./scan-diff-group";
import { ScanFirstLink } from "./scan-first-link";
import { ScanModelChangeNote } from "./scan-model-change-note";

export function ScanFixCheckCard({ scanId }: { scanId: string }) {
  const { data } = useSuspenseQuery(scanDiffQuery(scanId));
  if (!data.fixCheck) return null;
  const { verifyOnly, counts, groups } = scanFixCheckView(data.fixCheck, data.sameCommit);

  return (
    <Card>
      <CardHeader className="gap-1.5">
        <CardTitle>{verifyOnly ? "Fix check" : "Old problems, looked at again"}</CardTitle>
        <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
          <ScanFirstLink scanId={data.fixCheck.firstScanId} verifyOnly={verifyOnly} />: {counts}.
        </p>
        {verifyOnly && (
          <p className="max-w-copy text-sm font-medium leading-relaxed">
            This fix check did not look for new problems: run an ordinary Scan before you ship. Record a problem as
            fixed yourself, after the merge.
          </p>
        )}
        <ScanModelChangeNote scanId={scanId} previousScanId={data.fixCheck.firstScanId} />
      </CardHeader>
      {groups.length > 0 && (
        <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {groups.map((group) => (
            <ScanDiffGroup
              key={group.key}
              title={group.title}
              note={group.note}
              tone={group.tone}
              alert={group.alert}
              entries={group.entries}
            />
          ))}
        </CardContent>
      )}
    </Card>
  );
}
