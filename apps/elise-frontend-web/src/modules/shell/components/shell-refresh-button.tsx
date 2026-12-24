import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Button } from "#/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip";
import { useNow } from "#/lib/use-now";
import { cn } from "#/lib/utils";
import { toastWriteProblem } from "#/lib/write-toast";
import { refreshHint } from "../utils";

function RefreshHint() {
  const queryClient = useQueryClient();
  const nowMs = useNow();
  const read = queryClient
    .getQueryCache()
    .findAll({ type: "active" })
    .filter((query) => query.state.dataUpdatedAt > 0 && !query.isStatic())
    .map((query) => query.state.dataUpdatedAt);
  return refreshHint(read.length === 0 ? null : Math.min(...read), nowMs);
}

export function ShellRefreshButton() {
  const queryClient = useQueryClient();
  const refresh = useMutation({
    mutationFn: () => queryClient.invalidateQueries({}, { throwOnError: true }),
    onError: (error) => toastWriteProblem("We couldn't refresh everything on this page.", error),
  });

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Refresh"
            aria-busy={refresh.isPending}
            onClick={() => {
              if (!refresh.isPending) refresh.mutate();
            }}
          />
        }
      >
        <RefreshCw className={cn("size-3.5", refresh.isPending && "animate-spin")} />
      </TooltipTrigger>
      <TooltipContent>
        <RefreshHint />
      </TooltipContent>
    </Tooltip>
  );
}
