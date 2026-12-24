import { useSuspenseQuery } from "@tanstack/react-query";
import { notFound } from "@tanstack/react-router";
import { Badge } from "#/components/ui/badge";
import { repoLastScan, repoName, reposQuery } from "#/modules/repo";
import { ScanTime } from "#/modules/scan";
import { ShellPageHeader } from "#/modules/shell";
import { isListed, repoBadge, repoSubtitle } from "../utils";
import { SummaryFindings } from "./summary-findings";
import { SummaryRepoOverview } from "./summary-repo-overview";

export function SummaryRepoPage({ repoId }: { repoId: string }) {
  const { data } = useSuspenseQuery(reposQuery());
  const repo = data.repos.find((candidate) => candidate.id === repoId);
  if (!repo) throw notFound();
  const status = repoBadge(repo);
  const lastScan = repoLastScan(repo);

  return (
    <>
      <ShellPageHeader
        title={repoName(repo.url)}
        description={
          <>
            {repoSubtitle(repo)}{" "}
            {lastScan.at && (
              <>
                Latest scan{lastScan.anyBranch && " of any branch"} <ScanTime value={lastScan.at} />.{" "}
              </>
            )}
            Nothing here changes anything.
          </>
        }
        badges={<Badge variant={status.variant}>{status.label}</Badge>}
      />
      {isListed(repo) && (
        <>
          <SummaryRepoOverview repo={repo} />
          <SummaryFindings repo={repo} />
        </>
      )}
    </>
  );
}
