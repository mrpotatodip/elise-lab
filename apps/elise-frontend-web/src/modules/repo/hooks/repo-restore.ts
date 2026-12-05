import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { freeLimitOf } from "#/lib/engine-failure";
import { reportEvent } from "#/lib/reload-rules";
import { restoreRepo } from "../api";

export function useRestoreRepo(repoId: string, name: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => restoreRepo({ data: { repoId } }),
    onSuccess: async () => {
      toast.success(`${name} is back in your list.`);
      await reportEvent(queryClient, { type: "repo-restored" });
    },
    onError: (error) => {
      if (freeLimitOf(error) === null) toast.error(error.message);
    },
  });
}
