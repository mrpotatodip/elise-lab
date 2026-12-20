import { SkeletonCard, SkeletonIdentity, SkeletonStatStrip } from "#/components/ui/skeleton";

export function RepoFindingsSkeleton() {
  return <SkeletonCard className="h-87" rows={4} rowClassName="h-12" />;
}

export function RepoDetailSkeleton() {
  return (
    <>
      <SkeletonIdentity />
      <output className="contents" aria-label="Loading">
        <SkeletonStatStrip cells={3} className="h-80" />
        <RepoFindingsSkeleton />
      </output>
    </>
  );
}
