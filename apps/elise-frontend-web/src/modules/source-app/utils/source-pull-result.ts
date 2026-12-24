import type { SourcePull } from "../schemas";

const RESULT = {
  pending: { variant: "info", label: "Pending" },
  success: { variant: "success", label: "Passed" },
  failure: { variant: "destructive", label: "Failed" },
} as const;

const FINISHED = { variant: "neutral", label: "Scan finished" } as const;

const NO_ANSWER = "There is no answer for the newest commit. Open the Scan to see what it found.";

export const sourcePullResult = ({ scan, result }: Pick<SourcePull, "scan" | "result">) => {
  if (result) return { ...RESULT[result.state], text: result.text };
  if (scan === null) return null;
  if (scan.status === "queued" || scan.status === "running") return { ...RESULT.pending, text: scan.text };
  if (scan.status === "succeeded") return { ...FINISHED, text: result === null ? NO_ANSWER : scan.text };
  return { ...RESULT.failure, text: scan.text };
};
