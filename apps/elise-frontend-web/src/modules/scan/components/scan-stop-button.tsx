import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, AlertDescription } from "#/components/ui/alert";
import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogAction,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/components/ui/dialog";
import { writeProblem } from "#/lib/engine-timeout";
import { stopScan } from "../api";
import { reportEvent } from "#/lib/reload-rules";
import { isScanActive } from "../hooks";
import type { ScanStatus } from "../schemas";

export const canStopScan = (scan: Pick<ScanStatus, "status">): boolean => isScanActive(scan.status);

export function ScanStopButton({
  scanId,
  repoId,
  onRunner,
  size = "sm",
  className,
}: {
  scanId: string;
  repoId?: string;
  onRunner: boolean;
  size?: "sm" | "default";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const stop = useMutation({
    mutationFn: () => stopScan({ data: { scanId } }),
    onSuccess: async () => {
      await reportEvent(queryClient, { type: "scan-changed", repoId });
      setOpen(false);
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) stop.reset();
      }}
    >
      <DialogTrigger render={<Button variant="outline" size={size} className={className} />}>Stop</DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Stop this scan?</DialogTitle>
          <DialogDescription>
            {onRunner
              ? "The scan ends at once, and nothing it found is kept: no report and no findings. An older Runner may work on until it finishes, but its result is dropped too."
              : "The scan ends at once and its sandbox is destroyed. No report and no findings are kept. Findings found so far are dropped. The cost so far is still charged."}
          </DialogDescription>
        </DialogHeader>
        {stop.isError && (
          <DialogBody>
            <Alert variant="destructive">
              <AlertDescription>{writeProblem("We couldn't stop the scan.", stop.error)}</AlertDescription>
            </Alert>
          </DialogBody>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Keep running</DialogClose>
          <DialogAction variant="destructive" pending={stop.isPending} onClick={() => stop.mutate()}>
            {stop.isPending ? "Stopping…" : "Stop scan"}
          </DialogAction>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
