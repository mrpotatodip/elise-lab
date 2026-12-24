import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "#/components/ui/badge";
import { toastWriteProblem } from "#/lib/write-toast";
import { runnerShownState, type Runner } from "#/modules/runner";
import { setSourceRepoCheck, turnOffSourceRepoCheck } from "../api";
import { SOURCE_APP_COPY } from "../constants";
import { sourceAppKeys } from "../hooks";
import type { SourceRepoCheck } from "../schemas";
import { isOthersCheck, sourceCheckCapText } from "../utils";
import { SourceCheckForm } from "./source-check-form";
import { SourceConfirmDialog } from "./source-confirm-dialog";

type SourceCheckRowProps = {
  installId: string;
  repo: string;
  check: SourceRepoCheck | null;
  runners: Runner[];
  nowMs: number;
};

export function SourceCheckRow({ installId, repo, check, runners, nowMs }: SourceCheckRowProps) {
  const queryClient = useQueryClient();
  const on = check?.enabled === true;
  const refresh = () => queryClient.invalidateQueries({ queryKey: sourceAppKeys.repos(installId) });
  const save = useMutation({
    mutationFn: (choice: { runnerId: string; budgetCapUsd: number }) =>
      setSourceRepoCheck({ data: { installId, repo, ...choice } }),
    onSuccess: async () => {
      toast.success(on ? `Changes saved for ${repo}.` : `The check is on for ${repo}.`);
      await refresh();
    },
    onError: (error) =>
      toastWriteProblem(on ? "We couldn't save the changes." : "We couldn't turn the check on.", error),
  });
  const turnOff = useMutation({
    mutationFn: (checkId: string) => turnOffSourceRepoCheck({ data: { checkId } }),
    onSuccess: async () => {
      toast.success(`The check is off for ${repo}.`);
      await refresh();
    },
    onError: (error) => toastWriteProblem("We couldn't turn the check off.", error),
  });

  const runner = runners.find(({ id }) => id === check?.runnerId);
  const stopped = on && runner !== undefined && runnerShownState(runner, nowMs) !== "connected";
  const busy = save.isPending || turnOff.isPending;
  const turnOffButton = on && (
    <SourceConfirmDialog
      trigger={turnOff.isPending ? SOURCE_APP_COPY.turningOff : SOURCE_APP_COPY.turnOff}
      title={`Turn off the check for ${repo}?`}
      description={SOURCE_APP_COPY.turnOffHint}
      cancel={SOURCE_APP_COPY.keepOn}
      action={SOURCE_APP_COPY.turnOff}
      destructive
      disabled={busy}
      onConfirm={() => turnOff.mutate(check.id)}
    />
  );

  return (
    <li className="grid gap-4 py-5 first:pt-0 last:pb-0">
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-medium">{repo}</h3>
          <Badge variant={on ? "success" : "neutral"}>{on ? SOURCE_APP_COPY.checkOn : SOURCE_APP_COPY.checkOff}</Badge>
        </div>
        {stopped && (
          <p className="text-sm leading-relaxed text-status-warning">{SOURCE_APP_COPY.runnerStopped(runner.name)}</p>
        )}
        {check !== null && !on && (
          <p className="text-sm leading-relaxed text-muted-foreground">{SOURCE_APP_COPY.checkOffHint}</p>
        )}
      </div>
      {on && isOthersCheck(check, runners) ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
            {SOURCE_APP_COPY.othersCheck(runner, sourceCheckCapText(check.budgetCapUsd))}
          </p>
          {turnOffButton}
        </div>
      ) : (
        <SourceCheckForm
          repo={repo}
          check={check}
          runners={runners}
          nowMs={nowMs}
          busy={busy}
          saving={save.isPending}
          onSave={(choice) => save.mutate(choice)}
        >
          {turnOffButton}
        </SourceCheckForm>
      )}
    </li>
  );
}
