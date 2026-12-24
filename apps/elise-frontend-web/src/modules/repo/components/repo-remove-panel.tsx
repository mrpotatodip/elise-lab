import { useState } from "react";
import { useRouteContext, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import {
  Dialog,
  DialogAction,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/components/ui/dialog";
import { writeProblem } from "#/lib/engine-timeout";
import { reportEvent } from "#/lib/reload-rules";
import { PlanLimitNotice } from "#/modules/plan";
import { removeRepo } from "../api";
import { useRestoreRepo } from "../hooks";
import { canRemoveRepos, repoRemoveCopy } from "../utils";

type RepoRemovePanelProps = { repoId: string; name: string; isArchive: boolean; removedAt?: string | null };

export function RepoRemovePanel({ repoId, name, isArchive, removedAt }: RepoRemovePanelProps) {
  const { user } = useRouteContext({ from: "/_app" });
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: () => removeRepo({ data: { repoId } }),
    onSuccess: async () => {
      toast.success(`${name} removed. Its Scans stay on the Scans page.`);
      setOpen(false);
      await reportEvent(queryClient, { type: "repo-removed" });
      await navigate({ to: "/repos" });
    },
    onError: (error) => toast.error(writeProblem(`We couldn't remove ${name}.`, error)),
  });
  const restore = useRestoreRepo(repoId, name);
  const copy = repoRemoveCopy(name, isArchive, Boolean(removedAt));

  if (!canRemoveRepos(user?.powers ?? [])) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{copy.panel.title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">{copy.panel.description}</p>
        {removedAt ? (
          <Button type="button" variant="outline" disabled={restore.isPending} onClick={() => restore.mutate()}>
            {restore.isPending ? "Restoring" : "Restore repo"}
          </Button>
        ) : (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger render={<Button type="button" variant="outline" />}>Remove repo</DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>{copy.title}</DialogTitle>
                <DialogDescription>{copy.description}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose render={<Button type="button" variant="outline" />}>Keep it</DialogClose>
                <DialogAction
                  type="button"
                  variant="destructive"
                  pending={remove.isPending}
                  onClick={() => remove.mutate()}
                >
                  {remove.isPending ? "Removing…" : "Remove"}
                </DialogAction>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
        <PlanLimitNotice error={restore.error} className="basis-full" />
      </CardContent>
    </Card>
  );
}
