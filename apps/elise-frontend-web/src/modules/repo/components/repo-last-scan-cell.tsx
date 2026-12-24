import { ScanStatusBadge, ScanTime } from "#/modules/scan";
import type { Repo } from "../schemas";
import { repoLastScan } from "../utils";

export function RepoLastScanCell({ repo }: { repo: Repo }) {
  const { status, at, anyBranch } = repoLastScan(repo);
  return (
    <span className="grid justify-items-start gap-1">
      {status && <ScanStatusBadge status={status} />}
      <span className="text-xs text-muted-foreground">
        <ScanTime value={at} />
        {at && anyBranch && ", any branch"}
      </span>
    </span>
  );
}
