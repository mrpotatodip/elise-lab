import type { QueryClient, QueryKey } from "@tanstack/react-query";
import {
  CREDIT_QUERY_ROOT,
  FILE_QUERY_ROOT,
  FINDING_COMMENT_QUERY_ROOT,
  PLAN_QUERY_ROOT,
  PROJECT_QUERY_ROOT,
  REPO_QUERY_ROOT,
  SCAN_QUERY_ROOT,
  SIGNAL_QUERY_ROOT,
  UPLOAD_QUERY_ROOT,
  USAGE_QUERY_ROOT,
} from "#/lib/query-roots";

export type ReloadEvent =
  | { type: "decision-saved"; repoId: string; repo: string; fingerprints: readonly string[] }
  | { type: "scan-changed"; repoId?: string }
  | { type: "repo-added" | "repo-removed" | "repo-restored" | "upload-app-created" }
  | { type: "project-changed" }
  | { type: "zip-changed"; appId: string }
  | { type: "hint-dismissed" };

const readsMadeOld = (event: ReloadEvent): readonly QueryKey[] => {
  switch (event.type) {
    case "repo-added":
    case "repo-removed":
    case "repo-restored":
    case "upload-app-created":
      return [SCAN_QUERY_ROOT, REPO_QUERY_ROOT, PROJECT_QUERY_ROOT, FILE_QUERY_ROOT, UPLOAD_QUERY_ROOT];
    case "project-changed":
      return [PROJECT_QUERY_ROOT, REPO_QUERY_ROOT];
    case "zip-changed":
      return [[...UPLOAD_QUERY_ROOT, "archives", event.appId]];
    case "hint-dismissed":
      return [[...SIGNAL_QUERY_ROOT, "repo"]];
    case "decision-saved":
      return [
        [...REPO_QUERY_ROOT, "detail", event.repoId],
        [...REPO_QUERY_ROOT, "list"],
        ...event.fingerprints.map((fingerprint) => [...FINDING_COMMENT_QUERY_ROOT, "thread", event.repo, fingerprint]),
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
