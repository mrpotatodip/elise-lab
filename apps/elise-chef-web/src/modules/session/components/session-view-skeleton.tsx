import { SkeletonCard } from "#/components/ui/skeleton";
import { ShellPageHeaderSkeleton } from "#/modules/shell";
import { SessionColumns } from "./session-columns";

export function SessionViewSkeleton() {
  return (
    <>
      <ShellPageHeaderSkeleton />
      <output className="contents" aria-label="Loading">
        <SessionColumns aside={<SkeletonCard rows={4} rowClassName="h-8" />}>
          <SkeletonCard rows={2} rowClassName="h-24" />
          <SkeletonCard rows={2} rowClassName="h-24" />
        </SessionColumns>
      </output>
    </>
  );
}
