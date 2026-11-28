import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { openDemo } from "../api";

export function useDemoOpen() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: () => openDemo(),
    onSuccess: async ({ repoId }) => {
      await queryClient.invalidateQueries();
      await navigate({ to: "/repos/$repoId", params: { repoId }, search: { replay: true } });
    },
    onError: (error) => toast.error(`We couldn't open the demo. ${error.message}`),
  });
}
