import type { QueryClient, QueryKey } from "@tanstack/react-query";
import {
  CREDIT_QUERY_ROOT,
  FILE_QUERY_ROOT,
  FINDING_COMMENT_QUERY_ROOT,
  PLAN_QUERY_ROOT,
  REPO_QUERY_ROOT,
  SCAN_QUERY_ROOT,
  SIGNAL_QUERY_ROOT,
  USAGE_QUERY_ROOT,
} from "#/lib/query-roots";

export type ReloadEvent =
  | { type: "decision-saved"; repoId: string; repo: string; fingerprint: string }
  | { type: "scan-changed"; repoId?: string };

const readsMadeOld = (event: ReloadEvent): readonly QueryKey[] => {
  switch (event.type) {
    case "decision-saved":
      return [
        [...REPO_QUERY_ROOT, "detail", event.repoId],
        [...REPO_QUERY_ROOT, "list"],
        [...FINDING_COMMENT_QUERY_ROOT, "thread", event.repo, event.fingerprint],
        [...SCAN_QUERY_ROOT, "verdict", event.repoId],
        [...SCAN_QUERY_ROOT, "overview"],
        [...FILE_QUERY_ROOT],
      ];
    case "scan-changed":
      return [
        SCAN_QUERY_ROOT,
        event.repoId === undefined ? [...REPO_QUERY_ROOT, "detail"] : [...REPO_QUERY_ROOT, "detail", event.repoId],
        [...REPO_QUERY_ROOT, "list"],
        FILE_QUERY_ROOT,
        USAGE_QUERY_ROOT,
        CREDIT_QUERY_ROOT,
        PLAN_QUERY_ROOT,
        [...SIGNAL_QUERY_ROOT, "repo"],
      ];
  }
};

export async function reportEvent(queryClient: QueryClient, event: ReloadEvent): Promise<void> {
  await Promise.all(readsMadeOld(event).map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}
