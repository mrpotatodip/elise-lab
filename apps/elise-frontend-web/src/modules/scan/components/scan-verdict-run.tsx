import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Play } from "lucide-react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button";
import { retryRead } from "#/lib/engine-timeout";
import { toastWriteProblem } from "#/lib/write-toast";
import { PlanLimitNotice } from "#/modules/plan";
import { usageQuery } from "#/modules/usage";
import { createScan } from "../api";
import { reportEvent } from "#/lib/reload-rules";
import { isScanActive, scansQuery } from "../hooks";
import type { CreateScanInput, SourceProviderValue } from "../schemas";

type ScanVerdictRunProps = { repoId: string; repoUrl: string; branch: string; provider: SourceProviderValue };

// -----
// One click starts the scan the verdict is waiting for: the Branch by name,
// which reads its newest commit (ADR 0004). The engine allows one live scan
// per repository, so it is one scan at a time; the button is off while one
// runs, and when the month's budget is used up.
// -----
export function ScanVerdictRun({ repoId, repoUrl, branch, provider }: ScanVerdictRunProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: list } = useQuery({ ...scansQuery(), retry: retryRead });
  const { data: usage } = useQuery({ ...usageQuery(), retry: retryRead });
  const running = list?.scans.some((scan) => scan.repoId === repoId && isScanActive(scan.status)) === true;
  const budgetSpent = usage !== undefined && usage.budgetApplies !== false && usage.remainingUsd <= 0;

  const start = useMutation({
    mutationFn: (input: CreateScanInput) => createScan({ data: input }),
    onSuccess: async (scan) => {
      toast.success("Scan started. This page will update as it runs.");
      await reportEvent(queryClient, { type: "scan-changed", repoId });
      await navigate({ to: "/scans/$scanId", params: { scanId: scan.scanId } });
    },
    onError: (error) => toastWriteProblem("We couldn't start the scan.", error),
  });

  const reason = running
    ? "A scan of this repository is already running."
    : budgetSpent
      ? "This month's budget is used up."
      : null;

  return (
    <div className="grid justify-items-start gap-1.5">
      <Button
        variant="outline"
        size="sm"
        disabled={start.isPending || reason !== null}
        onClick={() => start.mutate({ provider, repo: repoUrl, ref: branch })}
      >
        <Play className="size-3.5" />
        {start.isPending ? "Starting…" : "Scan this branch again"}
      </Button>
      {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
      <PlanLimitNotice error={start.error} />
    </div>
  );
}
