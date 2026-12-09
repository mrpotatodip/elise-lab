import { Skeleton } from "#/components/ui/skeleton";
import { SessionColumns } from "./session-columns";

export function SessionViewSkeleton() {
  return (
    <>
      <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-3">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-5 w-40" />
      </header>
      <SessionColumns aside={<Skeleton className="h-64" />}>
        <Skeleton className="h-48" />
        <Skeleton className="h-48" />
      </SessionColumns>
    </>
  );
}
