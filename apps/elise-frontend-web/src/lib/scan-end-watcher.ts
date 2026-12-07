import type { Query, QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ScanStateSchema } from "@repo/contracts/elise";
import { REPO_QUERY_ROOT, SCAN_QUERY_ROOT } from "#/lib/query-roots";
import { reportEvent } from "#/lib/reload-rules";

const SeenScanSchema = z.looseObject({ scanId: z.string(), repoId: z.string().optional(), status: ScanStateSchema });

const PolledReadSchema = z.union([
  SeenScanSchema.transform((scan) => [scan]),
  z.looseObject({ scans: z.array(SeenScanSchema) }).transform((list) => list.scans),
  z.looseObject({ history: z.array(SeenScanSchema) }).transform((repo) => repo.history),
]);

const isPolledRead = (key: readonly unknown[]) =>
  (key[0] === SCAN_QUERY_ROOT[0] && (key[1] === "list" || (key[1] === "detail" && key.length === 3))) ||
  (key[0] === REPO_QUERY_ROOT[0] && key[1] === "detail" && key.length === 3);

const isActive = (status: string) => status === "queued" || status === "running";

export function watchScanEnds(queryClient: QueryClient): () => void {
  const seenActive = new Set<string>();
  const seenEnded = new Set<string>();
  const cache = queryClient.getQueryCache();

  const observe = (query: Query, report: boolean) => {
    if (!isPolledRead(query.queryKey)) return;
    const read = PolledReadSchema.safeParse(query.state.data);
    if (!read.success) return;

    for (const scan of read.data) {
      if (seenEnded.has(scan.scanId)) continue;
      if (isActive(scan.status)) {
        seenActive.add(scan.scanId);
        continue;
      }
      seenEnded.add(scan.scanId);
      if (report && seenActive.has(scan.scanId)) {
        void reportEvent(queryClient, { type: "scan-changed", repoId: scan.repoId });
      }
    }
  };

  for (const query of cache.getAll()) observe(query, false);

  return cache.subscribe((event) => {
    if (event.type === "added" || event.type === "updated") observe(event.query, true);
  });
}
