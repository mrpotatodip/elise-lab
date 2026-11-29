import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { SkeletonBar } from "#/components/ui/skeleton";
import { retryRead } from "#/lib/engine-timeout";
import { ScanMarkdown, scanFileQuery } from "#/modules/scan";
import { REPORT_FILE } from "#/modules/shared";

type DemoReplayReportProps = { scanId: string; shown: boolean };

export function DemoReplayReport({ scanId, shown }: DemoReplayReportProps) {
  const { data, error } = useQuery({ ...scanFileQuery(scanId, REPORT_FILE), retry: retryRead });
  if (!shown) return null;
  return (
    <Card>
      <CardHeader className="gap-1.5">
        <CardTitle>Report</CardTitle>
        <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">The written summary the scan saved.</p>
      </CardHeader>
      <CardContent className="overflow-hidden p-0">
        {error ? (
          <p className="p-5 text-sm text-destructive">
            We could not load the Report: {error.message}. Refresh to try again.
          </p>
        ) : data === undefined ? (
          <SkeletonBar className="m-5 h-64" />
        ) : (
          <ScanMarkdown source={data} />
        )}
      </CardContent>
    </Card>
  );
}
