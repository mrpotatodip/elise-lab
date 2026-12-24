import { lazy, Suspense, useId, useState, type ComponentProps } from "react";
import { noop, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/components/ui/dialog";
import { Skeleton } from "#/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip";
import { reposQuery } from "#/lib/repo-reads";

const loadScanNewForm = () => import("./scan-new-form");
const ScanNewForm = lazy(() => loadScanNewForm().then((module) => ({ default: module.ScanNewForm })));

type ScanNewDialogProps = {
  label?: string;
  size?: "default" | "sm";
  variant?: "default" | "outline";
  repo?: string;
  startBranch?: string;
  startRef?: string;
  provider?: ComponentProps<typeof ScanNewForm>["provider"];
  repoId?: string;
  problem?: string | null;
};

export function ScanNewDialog({
  label = "New scan",
  size = "sm",
  variant = "default",
  repo,
  startBranch,
  startRef,
  provider,
  repoId,
  problem = null,
}: ScanNewDialogProps) {
  const problemId = useId();
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();

  // -----
  // The form's code and the repositories it lists load when the pointer or
  // focus reaches the button, so the dialog opens with both already in hand.
  // -----
  const warm = () => {
    void loadScanNewForm();
    void queryClient.query(reposQuery()).catch(noop);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Tooltip disabled={!problem}>
        <TooltipTrigger
          render={
            <DialogTrigger
              render={
                <Button
                  size={size}
                  variant={variant}
                  aria-describedby={problem ? problemId : undefined}
                  onPointerEnter={warm}
                  onFocus={warm}
                />
              }
            />
          }
        >
          <Plus className="size-3.5" />
          {label}
          {problem && <span aria-hidden="true" className="size-2 rounded-full bg-mark-warning" />}
        </TooltipTrigger>
        <TooltipContent>{problem}</TooltipContent>
      </Tooltip>
      {problem && (
        <span id={problemId} hidden>
          {problem}
        </span>
      )}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Start a security audit</DialogTitle>
          <DialogDescription>Pick the code to check.</DialogDescription>
        </DialogHeader>
        <Suspense fallback={<Skeleton className="h-72 w-full" />}>
          <ScanNewForm
            repo={repo}
            startBranch={startBranch}
            startRef={startRef}
            provider={provider}
            repoId={repoId}
            onDone={() => setOpen(false)}
          />
        </Suspense>
      </DialogContent>
    </Dialog>
  );
}
