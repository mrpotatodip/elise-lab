import { Suspense } from "react";
import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { RepoParamSchema } from "@repo/contracts/elise";
import { z } from "zod";
import { orNotFound } from "#/lib/or-not-found";
import { RepoDetail, RepoDetailSkeleton, repoName, repoQuery } from "#/modules/repo";
import { scanStartOf } from "#/modules/scan";
import { ShellRouteNotFound } from "#/modules/shell";

const SearchSchema = z.object({ branch: z.string().min(1).optional() }).catch({});

// -----
// With no default recorded (every scan named its branch), open the branch that
// was scanned last, not the oldest one. A branch never scanned ranks last.
// -----
const newestScanned = <B extends { latestScanAt: string | null }>(branches: readonly B[]): B | undefined =>
  branches.reduce<B | undefined>(
    (best, branch) => (best === undefined || (branch.latestScanAt ?? "") > (best.latestScanAt ?? "") ? branch : best),
    undefined,
  );

// -----
// A repository has no page of its own: it opens its default branch, or the
// branch named in the link. A repository with no branch shows what to do next.
// -----
export const Route = createFileRoute("/_app/repos/$repoId")({
  validateSearch: SearchSchema,
  loaderDeps: ({ search }) => ({ branch: search.branch }),
  loader: async ({ context, params, deps }) => {
    if (!RepoParamSchema.safeParse(params).success) throw notFound();
    const repo = await context.queryClient
      .query({ ...repoQuery(params.repoId), staleTime: "static" })
      .catch(orNotFound);
    const target =
      repo.branches.find((branch) => branch.name === deps.branch) ??
      repo.branches.find((branch) => branch.isDefault) ??
      newestScanned(repo.branches);
    if (target)
      throw redirect({
        to: "/repos/$repoId/branches/$branchId",
        params: { repoId: params.repoId, branchId: target.id },
        replace: true,
      });
    return {
      name: repoName(repo.url),
      scanStart: repo.removedAt
        ? undefined
        : scanStartOf({ url: repo.url, isArchive: repo.provider === "upload", repoId: params.repoId }),
    };
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.name ?? "Repository"} · Elise` }] }),
  pendingComponent: RepoDetailSkeleton,
  notFoundComponent: ShellRouteNotFound,
  component: RepoPage,
});

function RepoPage() {
  const { repoId } = Route.useParams();
  return (
    <Suspense fallback={<RepoDetailSkeleton />}>
      <RepoDetail repoId={repoId} />
    </Suspense>
  );
}
