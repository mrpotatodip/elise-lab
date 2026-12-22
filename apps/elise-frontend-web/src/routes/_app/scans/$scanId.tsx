import { Suspense } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { FindingTriageSelect } from "#/modules/finding";
import {
  prefetchScanReport,
  type DiffFindingDecision,
  ScanDetail,
  ScanDetailSkeleton,
  scanQuery,
  scanRepoName,
} from "#/modules/scan";

const DIFF_SCAN_DECISIONS = ["open", "false_positive", "accepted_risk"] as const;

const diffDecision: DiffFindingDecision = ({ finding, repo, repoId, onSaved }) =>
  finding.fingerprint &&
  finding.detail && (
    <div className="flex items-center gap-3">
      <span className="text-sm font-medium">Your decision</span>
      <FindingTriageSelect
        finding={{
          repo,
          fingerprint: finding.fingerprint,
          title: finding.title,
          status: finding.state === "needs_validation" ? "needs_validation" : "confirmed",
          triage: finding.detail.triage,
        }}
        repoId={repoId}
        options={DIFF_SCAN_DECISIONS}
        onSaved={onSaved}
      />
    </div>
  );

export const Route = createFileRoute("/_app/scans/$scanId")({
  loader: async ({ context, params }) => {
    const scan = await context.queryClient.query({ ...scanQuery(params.scanId), staleTime: "static" });
    prefetchScanReport(context.queryClient, scan);
    const { owner, name } = scanRepoName(scan.repo, scan.scanId);
    return {
      name: owner ? `${owner}/${name}` : name,
      repoId: scan.repoId,
      branch: scan.branch ?? undefined,
      branchId: scan.branchId ?? undefined,
      commit: scan.commitSha?.slice(0, 7),
      startedAt: scan.createdAt,
    };
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.name ?? "Scan"} report · Elise` }] }),
  pendingComponent: ScanDetailSkeleton,
  component: ScanPage,
});

function ScanPage() {
  const { scanId } = Route.useParams();
  return (
    <Suspense fallback={<ScanDetailSkeleton />}>
      <ScanDetail scanId={scanId} diffDecision={diffDecision} />
    </Suspense>
  );
}
