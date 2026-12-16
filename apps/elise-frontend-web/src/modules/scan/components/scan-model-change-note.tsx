import { useQuery } from "@tanstack/react-query";
import { retryRead } from "#/lib/engine-timeout";
import { scanQuery } from "../hooks";
import { scanModelChange } from "../utils";

export function ScanModelChangeNote({ scanId, previousScanId }: { scanId: string; previousScanId: string }) {
  const { data: scan } = useQuery({ ...scanQuery(scanId), retry: retryRead });
  const { data: previous } = useQuery({ ...scanQuery(previousScanId), retry: retryRead });
  const change = scan ? scanModelChange(scan.model, previous?.model) : null;

  return change === null ? null : <p className="max-w-copy text-sm leading-relaxed text-status-warning">{change}</p>;
}
