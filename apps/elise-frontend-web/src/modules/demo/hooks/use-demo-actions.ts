import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { openDemo, skipDemoPrompt } from "../api";
import { demoKeys } from "./demo-prompt-queries";

export function useDemoActions(reposKey: QueryKey) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const open = useMutation({
    mutationFn: () => openDemo(),
    onSuccess: async ({ repoId }) => {
      queryClient.setQueryData(demoKeys.prompt(), { answered: true });
      void queryClient.invalidateQueries({ queryKey: reposKey });
      await navigate({ to: "/repos/$repoId", params: { repoId }, search: { replay: true } });
    },
    onError: (error) => toast.error(`We couldn't open the demo. ${error.message}`),
  });
  const skipPrompt = useMutation({
    mutationFn: () => skipDemoPrompt(),
    onSuccess: (answer) => queryClient.setQueryData(demoKeys.prompt(), answer),
    onError: (error) => toast.error(`We couldn't save your Skip for the account. ${error.message}`),
  });

  return { openDemo: open, skipPrompt };
}
