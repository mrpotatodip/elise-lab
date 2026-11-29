import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { writeProblem } from "#/lib/engine-timeout";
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
    onError: (error) => toast.error(writeProblem("We couldn't open the demo.", error)),
  });
  const skipPrompt = useMutation({
    mutationFn: () => skipDemoPrompt(),
    onSuccess: (answer) => queryClient.setQueryData(demoKeys.prompt(), answer),
    onError: (error) => toast.error(writeProblem("We couldn't save your Skip for the account.", error)),
  });

  return { openDemo: open, skipPrompt };
}
