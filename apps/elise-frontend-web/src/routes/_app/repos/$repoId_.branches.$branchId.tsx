import { Suspense } from "react";
import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { noop } from "@tanstack/react-query";
import { RepoParamSchema } from "@repo/contracts/elise";
import { orNotFound } from "#/lib/or-not-found";
import {
  repoBranchHistory,
  RepoDetail,
  RepoDetailSkeleton,
  repoFindingsQuery,
  repoName,
  repoQuery,
} from "#/modules/repo";
import { scanStartOf, verdictQuery } from "#/modules/scan";
import { ShellRouteNotFound } from "#/modules/shell";

export const Route = createFileRoute("/_app/repos/$repoId_/branches/$branchId")({
  loader: async ({ context, params }) => {
    if (!RepoParamSchema.safeParse(params).success) throw notFound();
    const repo = await context.queryClient
      .query({ ...repoQuery(params.repoId), staleTime: "static" })
      .catch(orNotFound);
    const branch = repo.branches.find((item) => item.id === params.branchId);
    if (!branch) throw redirect({ to: "/repos/$repoId", params: { repoId: params.repoId }, replace: true });
    await context.queryClient.infiniteQuery({
      ...repoFindingsQuery(params.repoId, { branch: branch.name }),
      staleTime: "static",
    });
    if (branch.latestCommit)
      void context.queryClient.query(verdictQuery(params.repoId, branch.latestCommit)).catch(noop);
    const branches = repo.branches
      .map((item) => ({
        id: item.id,
        name: item.name,
        isDefault: item.isDefault,
        latestScanAt: item.latestScanAt,
        status: repoBranchHistory(repo.history, item)[0]?.status ?? null,
      }))
      .toSorted(
        (a, b) =>
          Number(b.isDefault) - Number(a.isDefault) || (b.latestScanAt ?? "").localeCompare(a.latestScanAt ?? ""),
      );
    return {
      name: repoName(repo.url),
      branch: branch.name,
      repoId: params.repoId,
      branchId: branch.id,
      branches,
      scanStart: repo.removedAt
        ? undefined
        : scanStartOf({
            url: repo.url,
            isArchive: repo.provider === "upload",
            repoId: params.repoId,
            branch: branch.name,
          }),
    };
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData ? `${loaderData.name} · ${loaderData.branch}` : "Branch"} · Elise` }],
  }),
  pendingComponent: RepoDetailSkeleton,
  notFoundComponent: ShellRouteNotFound,
  component: BranchPage,
});

function BranchPage() {
  const { repoId, branchId } = Route.useParams();
  return (
    <Suspense fallback={<RepoDetailSkeleton />}>
      <RepoDetail repoId={repoId} branchId={branchId} />
    </Suspense>
  );
}
