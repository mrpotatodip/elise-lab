import { range, SkeletonBar, SkeletonCard, SkeletonIdentity, SkeletonStatStrip } from "#/components/ui/skeleton";

export function ScanDiffSkeleton() {
  return <SkeletonCard className="h-25" rows={0} />;
}

export function ScanFindingsTableSkeleton() {
  return (
    <div className="grid gap-3 p-5">
      {range(4).map((row) => (
        <SkeletonBar key={row} className="h-12 w-full" />
      ))}
    </div>
  );
}

export function ScanDetailSkeleton() {
  return (
    <>
      <SkeletonIdentity />
      <output className="contents" aria-label="Loading">
        <SkeletonStatStrip cells={3} className="h-74" />
        <SkeletonCard className="h-97" rows={4} rowClassName="h-12" />
        <SkeletonCard className="h-33" rows={0} />
        <SkeletonCard className="h-33" rows={0} />
      </output>
    </>
  );
}
