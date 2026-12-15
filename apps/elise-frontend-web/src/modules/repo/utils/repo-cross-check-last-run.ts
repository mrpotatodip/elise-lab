import type { CrossCheckRun } from "@repo/contracts/elise";
import { REPO_CROSS_CHECK_LAST_RUN } from "../constants/repo-cross-check-copy";

export const crossCheckLastRunNote = (run: CrossCheckRun | null | undefined): string | null => {
  if (!run) return null;
  switch (run.state) {
    case "queued":
    case "claimed":
      return REPO_CROSS_CHECK_LAST_RUN.running;
    case "failed":
      return REPO_CROSS_CHECK_LAST_RUN.failed(run.reason);
    case "cancelled":
      return REPO_CROSS_CHECK_LAST_RUN.stopped(run.reason);
    case "succeeded":
      return null;
  }
};
