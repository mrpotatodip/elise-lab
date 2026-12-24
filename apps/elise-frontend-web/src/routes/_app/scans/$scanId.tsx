import { Suspense } from "react";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { orNotFound } from "#/lib/or-not-found";
import { FindingTriageSelect } from "#/modules/finding";
import {
  prefetchScanReport,
  type DiffFindingDecision,
  ScanDetail,
  ScanDetailSkeleton,
  ScanIdInputSchema,
  scanQuery,
  scanRepoName,
  scanStartOf,
} from "#/modules/scan";
import { ShellRouteNotFound } from "#/modules/shell";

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
    if (!ScanIdInputSchema.safeParse(params).success) throw notFound();
    const scan = await context.queryClient
      .query({ ...scanQuery(params.scanId), staleTime: "static" })
      .catch(orNotFound);
    prefetchScanReport(context.queryClient, scan);
    const { owner, name } = scanRepoName(scan.repo, scan.scanId);
    return {
      name: owner ? `${owner}/${name}` : name,
      repoId: scan.repoId,
      branch: scan.branch ?? undefined,
      branchId: scan.branchId ?? undefined,
      commit: scan.commitSha?.slice(0, 7),
      startedAt: scan.createdAt,
      scanStart: scanStartOf({
        url: scan.repo,
        isArchive: Boolean(scan.archive),
        repoId: scan.repoId ?? undefined,
        branch: scan.branch ?? undefined,
      }),
    };
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.name ?? "Scan"} report · Elise` }] }),
  pendingComponent: ScanDetailSkeleton,
  notFoundComponent: ShellRouteNotFound,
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
